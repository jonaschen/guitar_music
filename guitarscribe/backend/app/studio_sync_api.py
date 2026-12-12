"""HTTP API router for PBI-06 studio-wide chord, bar boundary, and section synchronization."""
from __future__ import annotations

import asyncio
import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from .chord_practice_api import get_chord_practice_store
from .core.config import Settings
from .models.jobs import JobStatus
from .services.chord_practice import ChordConflict
from .services.song_structure import StructureConflict, source_for_job
from .services.studio_sync import (
    StudioHarmonyTimingSyncService,
    StudioSyncConflict,
    StudioSyncRequest,
    StudioSyncStore,
    StudioSyncUndoRequest,
)
from .song_structure_api import get_song_structure_store


def get_studio_sync_store() -> StudioSyncStore:
    return StudioSyncStore(Settings.from_env().work_dir / 'studio-sync.sqlite3')


def create_studio_sync_router(get_job_service, get_revision_store):
    router = APIRouter(prefix='/api/v1/jobs', tags=['Studio sync'])

    def current(job_id: str, job_service):
        try:
            job = job_service.get(job_id)
            if job.status != JobStatus.COMPLETED or job.score is None:
                raise HTTPException(409, '請等歌曲分析完成後再編輯工作室和弦與小節。')
            src = source_for_job(job, job_service.store.job_dir(job_id)).model_dump(mode='json')
            return job, src
        except FileNotFoundError as exc:
            raise HTTPException(404, '找不到這首歌曲的錄音或分析資料。') from exc
        except StructureConflict as exc:
            raise HTTPException(409, '原曲讀取時已變動，請重新載入。') from exc
        except OSError as exc:
            raise HTTPException(503, '目前無法讀取原曲，請保留草稿後重試。') from exc

    async def run(action):
        try:
            return await asyncio.to_thread(action)
        except (StudioSyncConflict, ChordConflict, StructureConflict) as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except sqlite3.OperationalError as exc:
            raise HTTPException(503, '保存資料暫時忙碌，請保留草稿後重試。') from exc

    @router.get('/{job_id}/studio-state')
    async def read_studio_state(
        job_id: str,
        job_service=Depends(get_job_service),
        structure_store=Depends(get_song_structure_store),
        chord_store=Depends(get_chord_practice_store),
        revision_store=Depends(get_revision_store),
        sync_store=Depends(get_studio_sync_store),
    ):
        def action():
            job, src = current(job_id, job_service)
            svc = StudioHarmonyTimingSyncService(
                structure_store=structure_store,
                chord_store=chord_store,
                revision_store=revision_store,
                sync_store=sync_store,
            )
            return svc.read_state(job, src)

        return await run(action)

    @router.post('/{job_id}/studio-sync')
    async def apply_studio_sync(
        job_id: str,
        body: StudioSyncRequest,
        job_service=Depends(get_job_service),
        structure_store=Depends(get_song_structure_store),
        chord_store=Depends(get_chord_practice_store),
        revision_store=Depends(get_revision_store),
        sync_store=Depends(get_studio_sync_store),
    ):
        def action():
            job, src = current(job_id, job_service)
            svc = StudioHarmonyTimingSyncService(
                structure_store=structure_store,
                chord_store=chord_store,
                revision_store=revision_store,
                sync_store=sync_store,
            )
            return svc.apply_sync(job, src, body)

        return await run(action)

    @router.post('/{job_id}/studio-sync/undo')
    async def undo_studio_sync(
        job_id: str,
        body: StudioSyncUndoRequest,
        job_service=Depends(get_job_service),
        structure_store=Depends(get_song_structure_store),
        chord_store=Depends(get_chord_practice_store),
        revision_store=Depends(get_revision_store),
        sync_store=Depends(get_studio_sync_store),
    ):
        def action():
            job, src = current(job_id, job_service)
            svc = StudioHarmonyTimingSyncService(
                structure_store=structure_store,
                chord_store=chord_store,
                revision_store=revision_store,
                sync_store=sync_store,
            )
            return svc.undo_sync(job, src, body)

        return await run(action)

    return router
