"""Disposable real full-studio API server for PBI-06 browser E2E verification."""
import argparse
import math
from pathlib import Path
import shutil
import struct
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi import Depends, FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
import uvicorn

from app.chord_practice_api import (
    create_chord_practice_router,
    get_chord_practice_store,
    get_chord_structure_path,
)
from app.learning_practice_api import create_learning_router, get_learning_store
from app.models.jobs import JobStatus
from app.models.score import SongScore
from app.root_practice_api import create_root_router, get_root_practice_store
from app.services.chord_practice import ChordPracticeStore
from app.services.learning_practice import LearningStore
from app.services.revisions import RevisionStore
from app.services.root_practice import RootPracticeStore, initial_document
from app.services.song_structure import SongStructureStore, source_for_job
from app.services.studio_sync import StudioSyncStore
from app.services.voicings import ChordVoicingProvider
from app.song_structure_api import create_song_structure_router, get_song_structure_store
from app.studio_sync_api import create_studio_sync_router, get_studio_sync_store


def create_fixture(directory: Path) -> FastAPI:
    beats = [
        {
            'time': round(bar * 2.0 + beat * 0.5, 4),
            'beat': beat + 1,
            'measure': bar + 1,
            'confidence': 0.92,
        }
        for bar in range(6)
        for beat in range(4)
    ]
    score = SongScore.model_validate(
        {
            'song': {
                'title': 'Studio sync fixture',
                'duration_seconds': 12.0,
                'source_start_seconds': 0.0,
            },
            'analysis': {
                'timing_status': 'metered',
                'key': 'C',
                'mode': 'major',
                'bpm': 120.0,
                'time_signature': '4/4',
            },
            'beats': beats,
            'chords': [
                {'id': 'orig-c', 'start': 0.0, 'end': 6.0, 'symbol': 'C'},
                {'id': 'orig-g', 'start': 6.0, 'end': 12.0, 'symbol': 'G'},
            ],
        }
    )
    job = SimpleNamespace(
        id='fixture-song',
        status=JobStatus.COMPLETED,
        skip_seconds=0.0,
        analysis_seconds=12.0,
        score=score,
    )
    original_score = job.score.model_dump_json()

    with wave.open(str(directory / 'analysis-source.wav'), 'wb') as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(8000)
        audio.writeframes(
            b''.join(
                struct.pack('<h', int(1000 * math.sin(i / 8000 * 2 * math.pi * 220)))
                for i in range(12 * 8000)
            )
        )

    roots = RootPracticeStore(directory / 'root-practice.sqlite3')
    roots.save(job.id, initial_document(job), 0)
    structures = SongStructureStore(directory / 'song-structure.sqlite3')
    source = source_for_job(job, directory).model_dump(mode='json')
    structures.save(
        job.id,
        {
            'schema_version': 1,
            'source': source,
            'candidate_sha256': None,
            'sections': [
                {
                    'id': identifier,
                    'start': start,
                    'end': end,
                    'label': identifier,
                    'display_label': name,
                    'name_review_status': 'user_confirmed',
                    'boundary_review_status': 'user_confirmed',
                }
                for identifier, start, end, name in [
                    ('intro', 0.0, 4.0, '前奏'),
                    ('chorus', 4.0, 10.0, '副歌'),
                    ('outro', 10.0, 12.0, '尾奏'),
                ]
            ],
        },
        0,
    )
    chords = ChordPracticeStore(directory / 'chord-practice.sqlite3')
    revisions = RevisionStore(directory / 'revisions')
    sync_store = StudioSyncStore(directory / 'studio-sync.sqlite3')

    def get(identifier: str):
        if identifier != job.id:
            raise FileNotFoundError(identifier)
        return job

    service = SimpleNamespace(get=get, store=SimpleNamespace(job_dir=lambda _: directory))
    get_service = lambda: service
    get_revs = lambda: revisions

    api = FastAPI()
    api.include_router(create_root_router(get_service))
    api.include_router(create_song_structure_router(get_service))
    api.include_router(create_chord_practice_router(get_service))
    api.include_router(create_learning_router(get_service))
    api.include_router(create_studio_sync_router(get_service, get_revs))

    api.dependency_overrides[get_learning_store] = lambda: LearningStore(
        directory / 'learning-practice.sqlite3'
    )
    api.dependency_overrides[get_root_practice_store] = lambda: roots
    api.dependency_overrides[get_song_structure_store] = lambda: structures
    api.dependency_overrides[get_chord_practice_store] = lambda: chords
    api.dependency_overrides[get_chord_structure_path] = lambda: structures.path
    api.dependency_overrides[get_studio_sync_store] = lambda: sync_store

    @api.get('/health')
    def health():
        return {'status': 'ok'}

    @api.get('/api/v1/capabilities')
    def capabilities():
        return {
            'melody_available': False,
            'vocal_separation_enabled': False,
            'youtube_enabled': False,
        }

    @api.get('/api/v1/jobs/{job_id}')
    def read_job(job_id: str):
        item = get(job_id)
        return {
            'id': item.id,
            'status': 'completed',
            'score': item.score.model_dump(mode='json'),
            'skip_seconds': item.skip_seconds,
            'analysis_seconds': item.analysis_seconds,
        }

    @api.get('/api/v1/jobs/{job_id}/audio')
    def read_job_audio(job_id: str):
        from fastapi.responses import FileResponse

        get(job_id)
        return FileResponse(directory / 'analysis-source.wav', media_type='audio/wav')

    @api.get('/revisions/{revision_id}')
    def read_revision(revision_id: str, store: RevisionStore = Depends(get_revs)):
        try:
            return store.load(revision_id)
        except FileNotFoundError as exc:
            raise HTTPException(404, 'Revision not found') from exc

    @api.get('/revisions/{revision_id}/history')
    def read_revision_history(revision_id: str, store: RevisionStore = Depends(get_revs)):
        try:
            return store.history(revision_id)
        except FileNotFoundError:
            return []

    @api.get('/chord-voicings')
    def chord_voicings(symbol: str, capo: int = 0, max_fret: int = 15):
        return ChordVoicingProvider().get(symbol, capo=capo, max_fret=max_fret)

    @api.get('/rhythm-patterns')
    def rhythm_patterns():
        return []

    @api.get('/fixture/invariants')
    def invariants():
        return {
            'original_job_score_unchanged': job.score.model_dump_json() == original_score,
        }

    return api


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=5295)
    parser.add_argument('--frontend', type=Path, required=True)
    args = parser.parse_args()
    with TemporaryDirectory(prefix='guitarscribe-studio-sync-') as temporary:
        root = FastAPI()
        root.mount('/backend', create_fixture(Path(temporary)))
        site = Path(temporary) / 'site'
        site.mkdir()
        shutil.copy2(args.frontend / 'index.html', site / 'index.html')
        shutil.copytree(args.frontend / 'assets', site / 'assets')
        root.mount('/', StaticFiles(directory=site, html=True))
        uvicorn.run(root, host='127.0.0.1', port=args.port, log_level='warning')


if __name__ == '__main__':
    main()
