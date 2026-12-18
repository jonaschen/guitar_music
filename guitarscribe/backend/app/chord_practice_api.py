"""Section-scoped chord drafts. The analysis, root and structure APIs stay separate."""
import asyncio
import logging
import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from .core.config import Settings
from .models.jobs import JobStatus
from .services.chord_context import review_context
from .services.chord_practice import ChordPracticeStore, ChordSave, ChordConflict, initial_document, read_structure
from .services.song_structure import source_for_job, StructureConflict
from .services.chord_reuse import ChordReuseService, ReuseRequest, ReuseApply, ReuseUndo, ReuseNotFound


from .services.score_chords import sync_working_chords

logger = logging.getLogger(__name__)


def get_chord_practice_store():
    return ChordPracticeStore(Settings.from_env().work_dir / 'chord-practice.sqlite3')


def get_chord_structure_path():
    return Settings.from_env().work_dir / 'song-structure.sqlite3'


def create_chord_practice_router(get_job_service, get_revision_store=None):
    router = APIRouter(prefix='/api/v1/jobs', tags=['Chord practice'])
    revisions_dep = get_revision_store or (lambda: None)

    def to_score(revisions, job_id, job, prev_doc, result):
        """PBI-09d: changed decisions reach the working score; the practice save stands even if this fails."""
        if revisions is None or job is None or not result.get('document'):
            return
        try:
            sync_working_chords(revisions, job, job_id, prev_doc, result['document'])
        except Exception:  # noqa: BLE001 - the chord score catches up on the next adoption
            logger.exception('Working score chord sync failed for %s', job_id)

    def current(job_id, service):
        try:
            job = service.get(job_id)
            if job.status != JobStatus.COMPLETED or job.score is None:
                raise HTTPException(409, '請等歌曲分析完成後再練習和弦。')
            return source_for_job(job, service.store.job_dir(job_id)).model_dump(mode='json'), job
        except FileNotFoundError:
            raise HTTPException(404, '錄音或分析已不在主機，已保存和弦仍可下載。')
        except StructureConflict:
            raise HTTPException(409, '原曲讀取時已變動，請重新載入。')
        except OSError:
            raise HTTPException(503, '目前無法讀取原曲，請保留草稿後重試。')

    def snapshot(result, source, structure, error=None):
        matches = bool(source and result['document'] and result['document']['source'] == source
                       and structure and structure['source'] == source)
        return dict(**result, current_source=source, source_matches=matches,
                    source_error=error or (None if matches else '原曲或歌曲結構來源不符，請保留草稿並重新載入。'))

    async def run(action):
        try: return await asyncio.to_thread(action)
        except ChordConflict as error: raise HTTPException(409, str(error))
        except ReuseNotFound as error: raise HTTPException(404, str(error))
        except ValueError as error: raise HTTPException(422, str(error))
        except sqlite3.OperationalError:
            raise HTTPException(503, '保存資料暫時忙碌，請保留草稿後重試。')

    @router.get('/{job_id}/chord-practice')
    async def read(job_id: str, service=Depends(get_job_service), store=Depends(get_chord_practice_store),
                   structure_path=Depends(get_chord_structure_path)):
        def action():
            result = store.read(job_id)
            try: source, job = current(job_id, service)
            except HTTPException as error:
                if result['document'] is None: raise
                return snapshot(result, None, None, error.detail)
            if result['document'] is None: result['document'] = initial_document(job, source)
            structure, _ = read_structure(structure_path, job_id)
            result['context_review'] = review_context(store, job_id, result['document'], structure)
            return snapshot(result, source, structure)
        return await run(action)

    @router.put('/{job_id}/chord-practice')
    async def save(job_id: str, body: ChordSave, service=Depends(get_job_service), store=Depends(get_chord_practice_store),
                   structure_path=Depends(get_chord_structure_path), revisions=Depends(revisions_dep)):
        def provider():
            source, job = current(job_id, service)
            return source, initial_document(job, source)
        def action():
            # Check availability before waiting for a structure lock. Recheck
            # both source hashes inside the guarded save via provider.
            source, job = current(job_id, service)
            prev = store.read(job_id)['document'] or initial_document(job, source)
            result = store.save(job_id, body, provider, structure_path)
            to_score(revisions, job_id, job, prev, result)
            return snapshot(result, result['document']['source'], dict(source=result['document']['source']))
        return await run(action)

    @router.get('/{job_id}/chord-practice/history')
    async def history(job_id: str, store=Depends(get_chord_practice_store)):
        return await run(lambda: store.history(job_id))

    def reuse_snapshot(result):
        saved = result['snapshot']
        source = saved['document']['source']
        return {**result, 'snapshot': snapshot(saved, source, dict(source=source))}

    @router.post('/{job_id}/chord-practice/reuse-plan')
    async def reuse_plan(job_id: str, body: ReuseRequest, service=Depends(get_job_service),
                         store=Depends(get_chord_practice_store), structure_path=Depends(get_chord_structure_path)):
        return await run(lambda: ChordReuseService(store, structure_path).plan(
            job_id, body, lambda: current(job_id, service)[0]))

    @router.post('/{job_id}/chord-practice/reuse-apply')
    async def reuse_apply(job_id: str, body: ReuseApply, service=Depends(get_job_service),
                          store=Depends(get_chord_practice_store), structure_path=Depends(get_chord_structure_path),
                          revisions=Depends(revisions_dep)):
        def action():
            source, job = current(job_id, service)
            prev = store.read(job_id)['document'] or initial_document(job, source)
            result = ChordReuseService(store, structure_path).apply(job_id, body, lambda: current(job_id, service)[0])
            to_score(revisions, job_id, job, prev, result['snapshot'])
            return reuse_snapshot(result)
        return await run(action)

    @router.get('/{job_id}/chord-practice/reuse-ledger')
    async def reuse_ledger(job_id: str, service=Depends(get_job_service),
                           store=Depends(get_chord_practice_store), structure_path=Depends(get_chord_structure_path)):
        def source():
            try: return current(job_id, service)[0]
            except HTTPException: return None
        return await run(lambda: ChordReuseService(store, structure_path).ledger(job_id, source))

    @router.post('/{job_id}/chord-practice/reuse-ledger/{operation_id}/undo')
    async def reuse_undo(job_id: str, operation_id: str, body: ReuseUndo, service=Depends(get_job_service),
                         store=Depends(get_chord_practice_store), structure_path=Depends(get_chord_structure_path),
                         revisions=Depends(revisions_dep)):
        def action():
            prev = store.read(job_id)['document']
            result = ChordReuseService(store, structure_path).undo(job_id, operation_id, body, lambda: current(job_id, service)[0])
            try: job = current(job_id, service)[1]
            except HTTPException: job = None
            to_score(revisions, job_id, job, prev, result['snapshot'])
            return reuse_snapshot(result)
        return await run(action)

    return router
