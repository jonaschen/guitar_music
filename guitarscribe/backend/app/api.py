import tempfile
import asyncio
import math
import json
import logging
from typing import Literal
from uuid import uuid4
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field

from .core.config import Settings
from .core.pipeline import AnalysisPipeline, create_pipeline
from .models.audio import SourceRequest, SourceType
from .models.analysis import AccidentalPreference, MelodyAnalysis, MelodyMode, RhythmSuggestion, ChordComplexity
from .models.jobs import AnalysisJob, JobStatus
from .models.analysis import ChordVoicing
from .services.voicings import ChordVoicingProvider
from .services.capo import CapoAdvisor, CapoRecommendation
from .services.voicing_optimizer import SongVoicingOptimizer
from .services.lyrics import import_lrc, import_text
from .services.lyric_worksheets import WorksheetSave
from .models.score import SongScore
from .models.lyrics import LyricLine, LyricsTrack
from .services.jobs import AnalysisJobService, JobQueueFullError, JobStore, safe_audio_suffix
from .exporters.chordpro import ChordProExporter
from .exporters.lrc import export_lrc
from .exporters.midi import PlaybackManifest, compile_playback_manifest, export_midi
from .exporters.musicxml import export_musicxml
from .services.revisions import RevisionStore
from .services.transposition import TranspositionService
from .sources.youtube import YouTubeAudioDownloader, validate_youtube_url
from .services.rate_limit import SubmissionRateLimiter
from .postprocess.rhythm import RhythmSuggester
from .services.playback_reference import reference_score
from .fretboard.mapper import SimpleFretboardMapper
from .postprocess.melody import MelodyPostProcessor
from .services.melody_edits import MelodyEditRequest, MelodyEditResponse, edit_melody
from .root_practice_api import create_root_router
from .song_structure_api import create_song_structure_router
from .chord_practice_api import create_chord_practice_router
from .learning_practice_api import create_learning_router
from .studio_sync_api import create_studio_sync_router


class TransposeScoreRequest(BaseModel):
    score: SongScore
    semitones: int = Field(default=0, ge=-11, le=11)
    accidental_preference: AccidentalPreference = AccidentalPreference.AUTO
    capo: int | None = Field(default=None, ge=0, le=12)


class HealthResponse(BaseModel):
    status: str = "ok"


class MelodyNotesRequest(BaseModel):
    text: str = Field(max_length=16000)
    expected_version: int = Field(ge=0)


def get_melody_note_store():
    from .services.melody_notes import MelodyNoteStore
    return MelodyNoteStore(Settings.from_env().work_dir / 'melody-notes.sqlite3')


def get_lyric_worksheet_store():
    from .services.lyric_worksheets import LyricWorksheetStore
    return LyricWorksheetStore(Settings.from_env().work_dir / 'lyric-worksheets.sqlite3')


_caption_drafts = None

def get_caption_drafts():
    global _caption_drafts
    from .services.caption_drafts import CaptionDraftService
    if _caption_drafts is None:
        settings=Settings.from_env()
        _caption_drafts=CaptionDraftService(settings.youtube_dl_binary,settings.youtube_js_runtime)
    return _caption_drafts


class CaptionPreviewRequest(BaseModel):
    track_id:str=Field(min_length=1,max_length=120)


class SaveRevisionRequest(BaseModel):
    score: SongScore
    revision_id: str | None = None
    create_new: bool = False


class SaveRevisionResponse(BaseModel):
    revision_id: str


class ChordTimingCandidateRequest(BaseModel):
    score: SongScore
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)
    time_basis: Literal['score_local', 'original_source']
    downbeats_confirmed: bool = False


class LyricsReplaceRequest(BaseModel):
    lyrics: LyricsTrack


class LyricLinePatchRequest(BaseModel):
    text: str | None = Field(default=None, min_length=1)
    start: float | None = Field(default=None, ge=0)
    end: float | None = Field(default=None, ge=0)


class LyricLineSplitRequest(BaseModel):
    character_index: int = Field(ge=1, description="Zero-based boundary between the retained and new lyric text.")


class LyricsRevisionResponse(BaseModel):
    revision_id: str
    score: SongScore


class YouTubeJobRequest(BaseModel):
    skip_seconds: float = Field(default=0, ge=0, allow_inf_nan=False)
    analysis_seconds: float | None = Field(default=None, gt=0, le=600, allow_inf_nan=False)
    url: str = Field(description="A single youtube.com or youtu.be video URL. Playlists are not accepted.")
    rights_confirmed: bool = Field(description="Must be true: the caller confirms they have rights to analyze this audio.")
    melody_mode: str = Field(default="vocal", description="Melody extraction mode: off (chords only), vocal, guitar, or mix.")
    chord_complexity: str = Field(default="standard", description="Chord vocabulary: simple, standard, or full.")
    separate_vocals: bool = Field(default=False, description="Request optional vocal separation when the server enables it.")


OPENAPI_TAGS = [
    {"name": "System", "description": "Service health and compatibility endpoints."},
    {"name": "Analysis jobs", "description": "Asynchronous local-upload and optional YouTube analysis jobs. Poll a job until it completes or fails."},
    {"name": "Scores", "description": "Score transformations, playback compilation, and export formats."},
    {"name": "Lyrics", "description": "User-provided lyrics import, manual timing, and exports. Optional previews retrieve only selected video captions, excluding automatic translations; they are unverified drafts."},
    {"name": "Revisions", "description": "Saved editable score revisions."},
    {"name": "Guitar", "description": "Chord voicing lookup, capo advice, and voicing optimization."},
]


app = FastAPI(
    title="GuitarScribe API",
    version="0.2.0",
    description=(
        "Audio analysis, editable scores, and local background analysis jobs. "
        "Submit only audio and lyrics you are permitted to use. For long-running analysis, "
        "create a job and poll its lifecycle endpoint rather than using the legacy synchronous route."
    ),
    openapi_tags=OPENAPI_TAGS,
)


@app.exception_handler(RequestValidationError)
async def request_validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    def json_safe(value):
        if isinstance(value, float) and not math.isfinite(value):
            return str(value)
        if isinstance(value, dict):
            return {key: json_safe(item) for key, item in value.items()}
        if isinstance(value, (list, tuple)):
            return [json_safe(item) for item in value]
        return value

    encoded_errors = jsonable_encoder(exc.errors())
    return JSONResponse(status_code=422, content={"detail": json_safe(encoded_errors)})


transposition_service = TranspositionService()
_job_service: AnalysisJobService | None = None
_submission_limiter: SubmissionRateLimiter | None = None

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_pipeline() -> AnalysisPipeline:
    return create_pipeline(Settings.from_env())


def get_submission_limiter() -> SubmissionRateLimiter:
    global _submission_limiter
    if _submission_limiter is None:
        settings = Settings.from_env()
        _submission_limiter = SubmissionRateLimiter(settings.submission_rate_limit, settings.submission_rate_window_seconds)
    return _submission_limiter


async def enforce_submission_rate_limit(request: Request, limiter: SubmissionRateLimiter = Depends(get_submission_limiter)) -> None:
    client_key = request.client.host if request.client else "unknown"
    allowed, retry_after = limiter.allow(client_key)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many analysis submissions; try again later.",
            headers={"Retry-After": str(retry_after)},
        )


def get_revision_store() -> RevisionStore:
    settings = Settings.from_env()
    return RevisionStore(settings.work_dir / "revisions")


def get_job_service() -> AnalysisJobService:
    global _job_service
    if _job_service is None:
        settings = Settings.from_env()
        _job_service = AnalysisJobService(
            JobStore(settings.work_dir / "jobs"),
            pipeline_factory=lambda: create_pipeline(settings),
            max_concurrent_jobs=settings.max_concurrent_jobs,
        max_queued_jobs=settings.max_queued_jobs,
        job_ttl_seconds=settings.job_ttl_seconds,
        youtube_downloader=YouTubeAudioDownloader(settings.youtube_dl_binary, settings.youtube_download_timeout_seconds, settings.max_upload_bytes, js_runtime=settings.youtube_js_runtime) if settings.youtube_enabled else None,
        )
    return _job_service


app.include_router(create_root_router(get_job_service))
app.include_router(create_song_structure_router(get_job_service))
app.include_router(create_chord_practice_router(get_job_service, get_revision_store))
app.include_router(create_learning_router(get_job_service))
app.include_router(create_studio_sync_router(get_job_service, get_revision_store))


@app.get("/health", response_model=HealthResponse, tags=["System"], summary="Check service health")
async def health() -> HealthResponse:
    return HealthResponse()


_ACTIVITY_LOG = logging.getLogger("guitarscribe.activity")


@app.get("/api/v1/activity", status_code=204, tags=["System"], summary="Record one practice-activity event")
async def record_activity(ev: str = Query(..., max_length=1500)) -> Response:
    """The owner's practice actions (what was edited, and how it ended), for improving the app.

    The event travels in the query string on purpose: the cloud gateway's request log keeps
    the full URL, so events are readable while the VM is stopped. No lyrics or audio.
    """
    try:
        event = json.loads(ev)
    except ValueError:
        raise HTTPException(422, "Activity event must be JSON.") from None
    if not isinstance(event, dict) or not isinstance(event.get("t"), str) or not 0 < len(event["t"]) <= 40:
        raise HTTPException(422, "Activity event needs a short type.")
    _ACTIVITY_LOG.info("user_activity %s", json.dumps(event, ensure_ascii=False, separators=(",", ":")))
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@app.get("/api/v1/capabilities", tags=["System"], summary="Read configured analysis capabilities")
async def capabilities() -> dict:
    from .services.capabilities import analysis_capabilities
    return analysis_capabilities(Settings.from_env())


@app.post("/scores/transpose", response_model=SongScore, tags=["Scores"], summary="Transpose an editable score")
async def transpose_score(request: TransposeScoreRequest) -> SongScore:
    return transposition_service.transpose_score(
        score=request.score,
        semitones=request.semitones,
        accidental_preference=request.accidental_preference,
        capo=request.capo,
    )


@app.post("/scores/remap-tab", response_model=SongScore, tags=["Scores"], summary="Remap melody Tab using saved guitar preferences")
async def remap_tab(score: SongScore) -> SongScore:
    result = score.model_copy(deep=True)
    result.melody = SimpleFretboardMapper().map_notes(
        MelodyAnalysis(notes=result.melody),
        capo=result.analysis.capo,
        max_fret=result.guitar.max_fret,
        preference=result.guitar.tab_preference,
    ).notes
    return result


@app.post("/scores/melody/edit", response_model=MelodyEditResponse, tags=["Scores"])
async def edit_score_melody(request: MelodyEditRequest) -> MelodyEditResponse:
    try:
        return edit_melody(request)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


class SimplifyMelodyRequest(BaseModel):
    score: SongScore
    mode: MelodyMode = MelodyMode.VOCAL
    min_confidence: float = Field(default=0.55, ge=0, le=1)
    min_duration: float = Field(default=0.16, ge=0.04, le=2)


@app.post("/scores/melody/simplify", response_model=SongScore, tags=["Scores"], summary="Create a cleaner editable melody draft without DSP")
async def simplify_melody(request: SimplifyMelodyRequest) -> SongScore:
    """Apply stricter note cleanup to an existing analysis result.

    This is intentionally a reversible score edit, not a second transcription.
    It removes low-confidence/very short candidates, restores a monophonic
    contour, and rebuilds the displayed Tab positions.
    """
    result = request.score.model_copy(deep=True)
    processor = MelodyPostProcessor()
    notes = processor.remove_low_confidence(result.melody, request.min_confidence)
    notes = processor.remove_short_notes(notes, request.min_duration)
    notes = processor.quantize_to_beats(notes, result.beats)
    notes = processor.select_monophonic_line(notes, request.mode)
    notes = processor.remove_isolated_pitch_leaps(notes)
    notes = processor.remove_register_outliers(notes)
    notes = processor.merge_repeated(notes)
    result.melody = SimpleFretboardMapper().map_notes(
        MelodyAnalysis(notes=notes),
        capo=result.analysis.capo,
        max_fret=result.guitar.max_fret,
        preference=result.guitar.tab_preference,
    ).notes
    warning = "Melody was simplified from the existing estimate; compare it with the source audio and use Undo to restore all candidates."
    if warning not in result.analysis.warnings:
        result.analysis.warnings.append(warning)
    return result


@app.get("/rhythm-patterns", response_model=list[RhythmSuggestion], tags=["Scores"], summary="List local playable rhythm templates")
async def list_rhythm_patterns(time_signature: str = "4/4") -> list[RhythmSuggestion]:
    """Expose data-only local templates for manual score accompaniment edits."""
    return RhythmSuggester(Settings.from_env().rhythm_patterns_dir).available_patterns(time_signature)


@app.get("/scores/playback/reference", response_model=PlaybackManifest, tags=["Scores"])
async def playback_reference(within_bar: bool = False, groove: Literal["balanced", "syncopated"] = "balanced", chords_per_bar: Literal["1", "2", "3"] | None = None):
    return compile_playback_manifest(reference_score(within_bar=within_bar, groove=groove, chords_per_bar=int(chords_per_bar) if chords_per_bar else None))


@app.post(
    "/api/v1/jobs",
    response_model=AnalysisJob,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["Analysis jobs"],
    summary="Queue an uploaded audio file for analysis",
    description="Returns immediately. Poll `GET /api/v1/jobs/{job_id}` until the job is completed, failed, or cancelled.",
)
async def create_analysis_job(
    audio_file: UploadFile = File(...),
    rights_confirmed: bool = Form(...),
    melody_mode: str = Form(default="vocal"),
    chord_complexity: str = Form(default="standard"),
    separate_vocals: bool = Form(default=False),
    skip_seconds: float = Form(default=0, ge=0, allow_inf_nan=False),
    analysis_seconds: float | None = Form(default=None, gt=0, le=600, allow_inf_nan=False),
    _rate_limit: None = Depends(enforce_submission_rate_limit),
    job_service: AnalysisJobService = Depends(get_job_service),
) -> AnalysisJob:
    """Queue a local upload for analysis and return immediately."""
    if not rights_confirmed:
        raise HTTPException(status_code=400, detail="Rights must be confirmed")
    limit = Settings.from_env().max_upload_bytes
    content = await audio_file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(status_code=413, detail="Audio upload exceeds the configured size limit")
    try:
        return await job_service.submit(
            filename=audio_file.filename or "upload.wav",
            content=content,
            melody_mode=melody_mode,
            separate_vocals=separate_vocals,
            chord_complexity=chord_complexity,
            skip_seconds=skip_seconds,
            analysis_seconds=analysis_seconds,
        )
    except JobQueueFullError as exc:
        raise HTTPException(status_code=503, detail=str(exc), headers={"Retry-After": "30"}) from exc


@app.post(
    "/api/v1/youtube-jobs",
    response_model=AnalysisJob,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["Analysis jobs"],
    summary="Queue a permitted single-video YouTube analysis",
    description="Available only when the server enables the resolver. Cookies, credentials, playlists, and arbitrary downloader arguments are never accepted.",
)
async def create_youtube_analysis_job(
    request: YouTubeJobRequest,
    _rate_limit: None = Depends(enforce_submission_rate_limit),
    job_service: AnalysisJobService = Depends(get_job_service),
) -> AnalysisJob:
    if not request.rights_confirmed:
        raise HTTPException(status_code=400, detail="Rights must be confirmed")
    try:
        return await job_service.submit_youtube(validate_youtube_url(request.url), request.melody_mode, request.chord_complexity, request.separate_vocals, request.skip_seconds, request.analysis_seconds)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post('/api/v1/jobs/{job_id}/retry', response_model=AnalysisJob, status_code=202, tags=['Analysis jobs'])
async def retry_analysis_job(job_id: str,
    _rate_limit: None = Depends(enforce_submission_rate_limit),
    job_service: AnalysisJobService = Depends(get_job_service)) -> AnalysisJob:
    try:
        return await job_service.retry(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail='Analysis job not found') from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except JobQueueFullError as exc:
        raise HTTPException(status_code=503, detail=str(exc), headers={'Retry-After': '30'}) from exc


@app.get("/api/v1/jobs/{job_id}", response_model=AnalysisJob, tags=["Analysis jobs"], summary="Read job status and result")
async def get_analysis_job(
    job_id: str,
    job_service: AnalysisJobService = Depends(get_job_service),
) -> AnalysisJob:
    try:
        return job_service.get(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Analysis job not found") from exc


@app.get('/api/v1/jobs/{job_id}/timing-preview', tags=['Analysis jobs'])
async def get_local_timing_preview(job_id: str, job_service: AnalysisJobService = Depends(get_job_service)):
    from .services.partial_timing import preview_for_job
    try:
        job = job_service.get(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, 'Analysis job not found') from exc
    if job.status != JobStatus.COMPLETED or job.score is None:
        raise HTTPException(409, 'Timing preview is available after analysis completes')
    return await asyncio.to_thread(preview_for_job, job, job_service.store.job_dir(job_id))


@app.get('/api/v1/jobs/{job_id}/grid-suggestion', tags=['Analysis jobs'])
async def get_grid_suggestion(job_id: str, job_service: AnalysisJobService = Depends(get_job_service)):
    from .services.grid_suggestion import suggest_for_job
    try:
        job = job_service.get(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, 'Analysis job not found') from exc
    if job.status != JobStatus.COMPLETED or job.score is None:
        raise HTTPException(409, 'A grid suggestion is available after analysis completes')
    return await asyncio.to_thread(suggest_for_job, job, job_service.store.job_dir(job_id))


def require_note_source(job_id, service):
    try:
        job = service.get(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, 'Analysis job not found') from exc
    if job.status != JobStatus.COMPLETED or job.score is None:
        raise HTTPException(409, 'Notes require a completed source')


@app.get('/api/v1/jobs/{job_id}/melody-notes')
async def read_melody_notes(job_id: str, service=Depends(get_job_service), store=Depends(get_melody_note_store)):
    notes = await asyncio.to_thread(store.read, job_id)
    # Existing handwritten notes outlive source-audio/job cleanup. A restored
    # score revision still carries that source job ID.
    if notes['version'] == 0:
        require_note_source(job_id, service)
    return notes


@app.put('/api/v1/jobs/{job_id}/melody-notes')
async def save_melody_notes(job_id: str, body: MelodyNotesRequest, service=Depends(get_job_service), store=Depends(get_melody_note_store)):
    from .services.melody_notes import NoteConflict
    notes = await asyncio.to_thread(store.read, job_id)
    if notes['version'] == 0:
        require_note_source(job_id, service)
    try:
        return await asyncio.to_thread(store.save, job_id, body.text, body.expected_version)
    except NoteConflict as exc:
        raise HTTPException(409, 'Notes changed in another browser; reload before saving') from exc


@app.get('/api/v1/jobs/{job_id}/lyric-worksheet')
async def read_lyric_worksheet(job_id:str,service=Depends(get_job_service),store=Depends(get_lyric_worksheet_store)):
    sheet=await asyncio.to_thread(store.read,job_id)
    if sheet['version']==0:require_note_source(job_id,service)
    return sheet


@app.put('/api/v1/jobs/{job_id}/lyric-worksheet')
async def save_lyric_worksheet(job_id:str,body:WorksheetSave,service=Depends(get_job_service),store=Depends(get_lyric_worksheet_store)):
    from .services.lyric_worksheets import WorksheetConflict,WorksheetUpgradeRequired
    sheet=await asyncio.to_thread(store.read,job_id)
    if sheet['version']==0:require_note_source(job_id,service)
    try:return await asyncio.to_thread(store.save,job_id,body.document,body.expected_version,body.anchor_schema)
    except WorksheetUpgradeRequired as exc:raise HTTPException(409,'工作頁已有小節定位，請備份草稿並重新整理整個頁面後再編輯。') from exc
    except WorksheetConflict as exc:raise HTTPException(409,'工作頁已在其他分頁更新，請保留草稿並載入最新版本。') from exc


def caption_job(job_id,service):
    require_note_source(job_id,service)
    job=service.get(job_id)
    if job.source_type!=SourceType.YOUTUBE or not job.source_url:raise HTTPException(409,'這個來源沒有影片字幕，可貼上歌詞或匯入LRC。')
    return job


@app.get('/api/v1/jobs/{job_id}/lyric-caption-tracks')
async def get_lyric_caption_tracks(job_id:str,service=Depends(get_job_service),captions=Depends(get_caption_drafts)):
    from .services.caption_drafts import CaptionUnavailable
    if not Settings.from_env().youtube_enabled:raise HTTPException(503,'此環境未啟用影片字幕取得，可貼上歌詞或匯入LRC。')
    job=caption_job(job_id,service)
    try:tracks=await captions.tracks(job)
    except CaptionUnavailable as exc:raise HTTPException(502,str(exc)) from exc
    return dict(job_id=job_id,tracks=[{k:v for k,v in t.items() if k!='url'} for t in tracks],
                message='請選擇語言並預覽；字幕不一定是歌詞。' if tracks else '這支影片沒有可用字幕，可貼上歌詞或匯入LRC。')


@app.post('/api/v1/jobs/{job_id}/lyric-caption-preview')
async def preview_lyric_captions(job_id:str,body:CaptionPreviewRequest,service=Depends(get_job_service),captions=Depends(get_caption_drafts)):
    from .services.caption_drafts import CaptionUnavailable
    if not Settings.from_env().youtube_enabled:raise HTTPException(503,'此環境未啟用影片字幕取得，可貼上歌詞或匯入LRC。')
    job=caption_job(job_id,service)
    try:return await captions.preview(job,body.track_id)
    except CaptionUnavailable as exc:raise HTTPException(502,str(exc)) from exc


@app.post("/api/v1/jobs/{job_id}/cancel", response_model=AnalysisJob, tags=["Analysis jobs"], summary="Cancel a queued or running analysis job")
async def cancel_analysis_job(
    job_id: str,
    job_service: AnalysisJobService = Depends(get_job_service),
) -> AnalysisJob:
    try:
        return job_service.cancel(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Analysis job not found") from exc


@app.post("/api/v1/jobs/{job_id}/melody-candidate", response_model=SongScore, tags=["Scores"])
async def build_contour_candidate(job_id: str, score: SongScore,
                                  job_service: AnalysisJobService = Depends(get_job_service)) -> SongScore:
    """Generate an explicit, unsaved candidate from this job's preserved contour."""
    from .evaluation.bounded_checkpoint import build_score
    from .models.melody_contour import MelodyContour
    try:
        job = job_service.get(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Analysis job not found") from exc
    if job.status != JobStatus.COMPLETED or job.score is None:
        raise HTTPException(status_code=409, detail="Requires a completed analysis")
    original = job.score
    if (original.provenance.melody_engine != "pyin_vocal"
            or not original.provenance.parameters.get("vocal_source_separated")):
        raise HTTPException(status_code=409, detail="Requires isolated vocal pYIN contour")
    if (score.song.duration_seconds != original.song.duration_seconds
            or score.song.source_start_seconds != original.song.source_start_seconds
            or score.key_context != original.key_context or score.melody != original.melody):
        raise HTTPException(status_code=409, detail="Working melody/key/timeline differs from this analysis; preserve your revision and use the original analysis for this candidate")
    try:
        contour = MelodyContour.model_validate_json((job_service.store.job_dir(job_id) / "melody-contour.json").read_bytes())
        candidate = await asyncio.to_thread(build_score, score, contour)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Saved contour is unavailable") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    candidate.provenance.parameters["candidate_source_job_id"] = job_id
    return candidate


@app.post('/scores/chord-grid-candidate', tags=['Scores'])
async def chord_grid_candidate(score: SongScore):
    from .services.chord_grid_candidate import build_chord_grid_candidate
    if score.provenance.parameters.get('chord_grid_candidate'):
        raise HTTPException(409, 'Restore the original score before generating another chord-grid candidate')
    try:
        candidate, report = await asyncio.to_thread(build_chord_grid_candidate, score)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return dict(score=candidate, report=report, applied=False, saved=False)


@app.post('/scores/performance-draft', tags=['Scores'])
async def performance_draft(score: SongScore):
    from .services.performance_draft import build_performance_draft
    try:
        candidate, report = await asyncio.to_thread(build_performance_draft, score)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return dict(score=candidate, report=report, applied=False, saved=False)


class ChordEntryAuditRequest(BaseModel):
    score: SongScore
    mode: Literal['original', 'sparse', 'continuous'] = 'original'


@app.post('/scores/chord-entry-audit', tags=['Scores'])
async def chord_entry_audit(request: ChordEntryAuditRequest):
    from .services.chord_entry_audit import audit_chord_entries
    try:
        return await asyncio.to_thread(audit_chord_entries, request.score, request.mode)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


class ChordEntryPerformanceRequest(BaseModel):
    score: SongScore
    mode: Literal['sparse', 'continuous']
    output: Literal['preview', 'midi'] = 'preview'


@app.post('/scores/chord-entry-performance', tags=['Scores'])
async def chord_entry_performance(request: ChordEntryPerformanceRequest):
    from .services.chord_entry_performance import build_entry_performance, POLICY
    from .exporters.midi import export_manifest_midi
    try:
        original, candidate, changes, skipped = await asyncio.to_thread(build_entry_performance, request.score, request.mode)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if request.output == 'midi':
        return Response(export_manifest_midi(candidate), media_type='audio/midi',
                        headers={'X-Playback-Revision': candidate.revision})
    return dict(policy=POLICY, original=original, candidate=candidate, changes=changes,
                skipped=skipped, applied=False, saved=False,
                warning='Experimental performance only. Chord accuracy and cross-source quality are unverified; restore by selecting original. MIDI note durations do not reproduce browser acoustic release tails.')


@app.post('/scores/chord-timing-candidate', tags=['Scores'])
async def chord_timing_candidate(request: ChordTimingCandidateRequest):
    from .services.chord_timing_candidate import build_timing_candidate
    if not request.downbeats_confirmed:
        raise HTTPException(409, 'Confirm the downbeats in this range before requesting a timing candidate')
    offset = request.score.song.source_start_seconds if request.time_basis == 'original_source' else 0
    try:
        candidate, changes, skipped = await asyncio.to_thread(build_timing_candidate, request.score, request.start-offset, request.end-offset)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {'score': candidate, 'changes': changes, 'skipped': skipped,
            'score_local_range': [request.start-offset, request.end-offset], 'applied': False, 'saved': False}


@app.post('/scores/chord-timing-restore', response_model=SongScore, tags=['Scores'])
async def chord_timing_restore(score: SongScore):
    from .services.chord_timing_candidate import restore_detected_timing
    try:
        return restore_detected_timing(score)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/v1/jobs/{job_id}/accompaniment-candidate", response_model=SongScore, tags=["Scores"])
async def accompaniment_candidate(job_id: str, score: SongScore,
                                  job_service: AnalysisJobService = Depends(get_job_service)) -> SongScore:
    from .services.accompaniment_candidate import analyze_existing_stem
    from .analyzers.worker import run_blocking_analysis
    try:
        job = job_service.get(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, 'Analysis job not found') from exc
    if job.status != JobStatus.COMPLETED or job.score is None:
        raise HTTPException(409, 'Requires a completed analysis')
    original = job.score
    if (score.song.duration_seconds != original.song.duration_seconds
            or score.song.source_start_seconds != original.song.source_start_seconds
            or score.key_context != original.key_context or score.chords != original.chords
            or any(c.edited for c in score.chords) or score.key_context.transpose_semitones
            or score.analysis.capo or score.guitar.capo):
        raise HTTPException(409, 'Use original unedited chords at Capo 0; preserve existing revisions first')
    if not original.provenance.parameters.get('vocal_source_separated'):
        raise HTTPException(409, 'Requires an existing verified separated source')
    directory = job_service.store.job_dir(job_id)
    if not all((directory/name).is_file() for name in ('analysis-source.wav', 'accompaniment-stem.wav')):
        raise HTTPException(404, 'Saved accompaniment is unavailable; no separation was started')
    try:
        return await run_blocking_analysis(analyze_existing_stem, score, directory, job_id)
    except (ImportError, OSError) as exc:
        raise HTTPException(503, 'Existing accompaniment or Chordino runtime unavailable') from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get("/api/v1/jobs/{job_id}/audio", tags=["Analysis jobs"], summary="Download normalized source audio for a completed job")
async def get_job_audio(job_id: str, job_service: AnalysisJobService = Depends(get_job_service)) -> FileResponse:
    try:
        job = job_service.get(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Analysis job not found") from exc
    if job.status != JobStatus.COMPLETED:
        raise HTTPException(status_code=409, detail="Audio is available after analysis completes")
    directory = job_service.store.job_dir(job_id)
    candidates = [directory / "analysis-source.wav"] if job.skip_seconds > 0 else list(directory.glob("input.*"))
    candidates = [path for path in candidates if path.is_file()]
    if not candidates:
        raise HTTPException(status_code=404, detail="Job audio is unavailable")
    return FileResponse(candidates[0], filename=f"guitarscribe-source{candidates[0].suffix}")


@app.get("/api/v1/jobs/{job_id}/artifacts/{artifact_name}", tags=["Analysis jobs"], summary="Play a persisted diagnostic audio artifact")
async def get_job_audio_artifact(job_id: str, artifact_name: str, job_service: AnalysisJobService = Depends(get_job_service)) -> FileResponse:
    try:
        job = job_service.get(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Analysis job not found") from exc
    if job.status != JobStatus.COMPLETED:
        raise HTTPException(status_code=409, detail="Diagnostic audio is available after analysis completes")
    allowed = {"vocal-stem", "accompaniment-stem", "raw-melody", "final-melody", "melody-contour"}
    if artifact_name not in allowed:
        raise HTTPException(status_code=404, detail="Unknown diagnostic artifact")
    artifact = job_service.store.job_dir(job_id) / f"{artifact_name}.wav"
    if not artifact.is_file():
        raise HTTPException(status_code=404, detail="This analysis does not contain that diagnostic artifact")
    return FileResponse(artifact, media_type="audio/wav", filename=f"guitarscribe-{artifact_name}.wav")


@app.post("/analyses", response_model=SongScore, deprecated=True, tags=["Analysis jobs"], summary="Analyze an upload synchronously (legacy)")
async def analyze_audio(
    audio_file: UploadFile = File(...),
    rights_confirmed: bool = Form(...),
    melody_mode: str = Form(default="vocal"),
    chord_complexity: str = Form(default="standard"),
    separate_vocals: bool = Form(default=False),
    pipeline: AnalysisPipeline = Depends(get_pipeline),
) -> SongScore:
    """Legacy synchronous endpoint retained for API compatibility."""
    if not rights_confirmed:
        raise HTTPException(status_code=400, detail="Rights must be confirmed")

    suffix = safe_audio_suffix(audio_file.filename)
    temp_path: Path | None = None
    try:
        limit = Settings.from_env().max_upload_bytes
        content = await audio_file.read(limit + 1)
        if len(content) > limit:
            raise HTTPException(status_code=413, detail="Audio upload exceeds the configured size limit")
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix, prefix="guitarscribe_upload_") as temp_file:
            temp_path = Path(temp_file.name)
            temp_file.write(content)

        return await pipeline.run(
            SourceRequest(
                source_type=SourceType.LOCAL,
                path=temp_path,
                rights_confirmed=rights_confirmed,
            ),
            {
                "melody_mode": melody_mode,
                "separate_vocals": separate_vocals,
                "chord_complexity": chord_complexity,
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    finally:
        if temp_path and temp_path.exists():
            temp_path.unlink()


@app.post("/revisions", response_model=SaveRevisionResponse, tags=["Revisions"], summary="Save an editable score revision")
async def save_revision(
    request: SaveRevisionRequest,
    revision_store: RevisionStore = Depends(get_revision_store),
) -> SaveRevisionResponse:
    try:
        revision_id = (revision_store.fork(request.revision_id, request.score)
                       if request.create_new and request.revision_id
                       else revision_store.save(request.score, request.revision_id))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return SaveRevisionResponse(revision_id=revision_id)


@app.get("/revisions/{revision_id}", response_model=SongScore, tags=["Revisions"], summary="Load an editable score revision")
async def load_revision(
    revision_id: str,
    revision_store: RevisionStore = Depends(get_revision_store),
) -> SongScore:
    try:
        return revision_store.load(revision_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/jobs/{job_id}/working-score", tags=["Revisions"], summary="Current working score of a song (every view edits this one)")
async def working_score(job_id: str, revision_store: RevisionStore = Depends(get_revision_store)) -> dict:
    revision_id = revision_store.current_revision(job_id)
    if revision_id is None:
        raise HTTPException(status_code=404, detail="No working score saved for this song yet")
    try:
        score = revision_store.load(revision_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"job_id": job_id, "revision_id": revision_id, "score": score.model_dump(mode="json")}


@app.get("/revisions/{revision_id}/history", tags=["Revisions"])
async def revision_history(revision_id: str, revision_store: RevisionStore = Depends(get_revision_store)) -> list[dict[str, str]]:
    try:
        return revision_store.history(revision_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/revisions/{revision_id}/lyrics", response_model=LyricsTrack, tags=["Lyrics"], summary="Read lyrics from a saved score revision")
async def load_revision_lyrics(revision_id: str, revision_store: RevisionStore = Depends(get_revision_store)) -> LyricsTrack:
    try:
        lyrics = revision_store.load(revision_id).lyrics
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if lyrics is None:
        raise HTTPException(status_code=404, detail="Revision has no lyrics")
    return lyrics


def _fork_lyrics_revision(revision_id: str, lyrics: LyricsTrack, revision_store: RevisionStore) -> LyricsRevisionResponse:
    try:
        score = revision_store.load(revision_id)
        next_score = score.model_copy(update={"lyrics": lyrics})
        next_revision_id = revision_store.fork(revision_id, next_score)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return LyricsRevisionResponse(revision_id=next_revision_id, score=next_score)


@app.put("/revisions/{revision_id}/lyrics", response_model=LyricsRevisionResponse, tags=["Lyrics"], summary="Replace lyrics and fork a score revision")
async def replace_revision_lyrics(
    revision_id: str,
    request: LyricsReplaceRequest,
    revision_store: RevisionStore = Depends(get_revision_store),
) -> LyricsRevisionResponse:
    return _fork_lyrics_revision(
        revision_id,
        request.lyrics.model_copy(update={"revision": request.lyrics.revision + 1}),
        revision_store,
    )


@app.patch("/revisions/{revision_id}/lyrics/lines/{line_id}", response_model=LyricsRevisionResponse, tags=["Lyrics"], summary="Patch one lyric line and fork a score revision")
async def patch_revision_lyric_line(
    revision_id: str,
    line_id: str,
    request: LyricLinePatchRequest,
    revision_store: RevisionStore = Depends(get_revision_store),
) -> LyricsRevisionResponse:
    try:
        lyrics = revision_store.load(revision_id).lyrics
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if lyrics is None:
        raise HTTPException(status_code=404, detail="Revision has no lyrics")
    patch = request.model_dump(exclude_unset=True, exclude_none=True)
    if not patch:
        raise HTTPException(status_code=422, detail="Provide at least one lyric line field to update")
    updated_lines: list[LyricLine] = []
    found = False
    for line in lyrics.lines:
        if line.id != line_id:
            updated_lines.append(line)
            continue
        found = True
        next_line = line.model_copy(update={**patch, "edited": True, "origin": "user"})
        if next_line.start is not None and next_line.end is not None and next_line.end < next_line.start:
            raise HTTPException(status_code=422, detail="Lyric end must not precede start")
        updated_lines.append(next_line)
    if not found:
        raise HTTPException(status_code=404, detail="Lyric line not found")
    return _fork_lyrics_revision(
        revision_id,
        lyrics.model_copy(update={"lines": updated_lines, "revision": lyrics.revision + 1}),
        revision_store,
    )


def _renumber_lyric_lines(lines: list[LyricLine]) -> list[LyricLine]:
    return [line.model_copy(update={"order": index}) for index, line in enumerate(lines)]


@app.post("/revisions/{revision_id}/lyrics/lines/{line_id}/split", response_model=LyricsRevisionResponse, tags=["Lyrics"], summary="Split one lyric line and fork a score revision")
async def split_revision_lyric_line(
    revision_id: str,
    line_id: str,
    request: LyricLineSplitRequest,
    revision_store: RevisionStore = Depends(get_revision_store),
) -> LyricsRevisionResponse:
    try:
        lyrics = revision_store.load(revision_id).lyrics
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if lyrics is None:
        raise HTTPException(status_code=404, detail="Revision has no lyrics")
    lines = sorted(lyrics.lines, key=lambda line: line.order)
    index = next((line_index for line_index, line in enumerate(lines) if line.id == line_id), -1)
    if index < 0:
        raise HTTPException(status_code=404, detail="Lyric line not found")
    line = lines[index]
    if request.character_index >= len(line.text):
        raise HTTPException(status_code=422, detail="Split must fall inside lyric text")
    before = line.text[:request.character_index].rstrip()
    after = line.text[request.character_index:].lstrip()
    if not before or not after:
        raise HTTPException(status_code=422, detail="Split must leave text on both lyric lines")
    split_time = None
    if line.start is not None and line.end is not None:
        split_time = line.start + (line.end - line.start) * (request.character_index / len(line.text))
    first_words = [word for word in line.words if split_time is None or (word.start + word.end) / 2 <= split_time]
    second_words = [word for word in line.words if split_time is None or (word.start + word.end) / 2 > split_time]
    first = line.model_copy(update={"text": before, "end": split_time, "words": first_words, "edited": True, "origin": "user"})
    second = LyricLine(
        id=f"{line.id}-split-{uuid4().hex[:8]}", order=line.order + 1,
        text=after, start=split_time, end=line.end, words=second_words,
        confidence=line.confidence, edited=True, origin="user",
    )
    return _fork_lyrics_revision(
        revision_id,
        lyrics.model_copy(update={"lines": _renumber_lyric_lines([*lines[:index], first, second, *lines[index + 1:]]), "revision": lyrics.revision + 1}),
        revision_store,
    )


@app.post("/revisions/{revision_id}/lyrics/lines/{line_id}/merge-next", response_model=LyricsRevisionResponse, tags=["Lyrics"], summary="Merge a lyric line with its next line and fork a score revision")
async def merge_revision_lyric_line_with_next(
    revision_id: str,
    line_id: str,
    revision_store: RevisionStore = Depends(get_revision_store),
) -> LyricsRevisionResponse:
    try:
        lyrics = revision_store.load(revision_id).lyrics
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if lyrics is None:
        raise HTTPException(status_code=404, detail="Revision has no lyrics")
    lines = sorted(lyrics.lines, key=lambda line: line.order)
    index = next((line_index for line_index, line in enumerate(lines) if line.id == line_id), -1)
    if index < 0:
        raise HTTPException(status_code=404, detail="Lyric line not found")
    if index + 1 >= len(lines):
        raise HTTPException(status_code=422, detail="Cannot merge the final lyric line")
    line, next_line = lines[index], lines[index + 1]
    merged = line.model_copy(update={
        "text": f"{line.text.rstrip()} {next_line.text.lstrip()}".strip(),
        "end": next_line.end if next_line.end is not None else line.end,
        "words": [*line.words, *next_line.words],
        "edited": True,
        "origin": "user",
    })
    return _fork_lyrics_revision(
        revision_id,
        lyrics.model_copy(update={"lines": _renumber_lyric_lines([*lines[:index], merged, *lines[index + 2:]]), "revision": lyrics.revision + 1}),
        revision_store,
    )

@app.post("/scores/chordpro", response_class=PlainTextResponse)
async def export_chordpro(score: SongScore) -> str:
    """Export an editable score as a chord-only ChordPro document."""
    return ChordProExporter().export(score)

@app.post("/scores/midi")
async def export_midi_score(score: SongScore) -> Response:
    if score.analysis.timing_status == 'unmetered':
        raise HTTPException(422, '拍格尚未確認，請下載和弦時間表或工作檔。')
    try:
        content = export_midi(score)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return Response(content=content, media_type="audio/midi", headers={"Content-Disposition": "attachment; filename=\"guitarscribe-melody.mid\""})

@app.post("/scores/playback/manifest", response_model=PlaybackManifest)
async def compile_score_playback(score: SongScore) -> PlaybackManifest:
    try:
        return compile_playback_manifest(score)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc

@app.post('/scores/audition-playback', response_model=PlaybackManifest)
async def compile_audition_playback(score: SongScore, content: Literal['chord','root']='chord',
        pulse: Literal['original','bar','two','one','half']='original', source_job: str | None=None,
        job_service: AnalysisJobService=Depends(get_job_service)):
    from .services.audition_playback import audition_manifest
    from .services.partial_timing import preview_for_job
    preview=None
    if pulse!='original' and score.analysis.timing_status=='unmetered':
        if not source_job:raise HTTPException(422,'需要來源歌曲的局部拍點。')
        params=score.provenance.parameters
        claimed=params.get('candidate_source_job_id')
        if claimed is None:claimed=params.get('analysis_source_job_id')
        if not isinstance(claimed,str) or not claimed.strip():
            claimed=next((edit.source_job_id for edit in score.melody_edits if edit.source_job_id),None)
        if claimed!=source_job:raise HTTPException(422,'局部拍點來源與目前樂譜不符。')

        try:job=job_service.get(source_job)
        except FileNotFoundError as exc:raise HTTPException(404,'找不到拍點來源。') from exc
        if job.status!=JobStatus.COMPLETED or job.score is None or job.score.song.duration_seconds!=score.song.duration_seconds or job.score.song.source_start_seconds!=score.song.source_start_seconds:
            raise HTTPException(422,'局部拍點與目前歌曲範圍不符。')
        preview=await asyncio.to_thread(preview_for_job,job,job_service.store.job_dir(source_job))
    try:return await asyncio.to_thread(audition_manifest,score,content,pulse,preview)
    except (ValueError,KeyError,TypeError) as exc:raise HTTPException(422,str(exc)) from exc

@app.post("/scores/musicxml", response_class=PlainTextResponse)
async def export_musicxml_score(score: SongScore) -> str:
    if score.analysis.timing_status == 'unmetered':
        raise HTTPException(422, '拍格尚未確認，無法匯出小節譜。')
    return export_musicxml(score)

class LyricsImportRequest(BaseModel):
    score: SongScore
    content: str = Field(min_length=1)
    language: str = "und"

@app.post("/scores/lyrics/import-text", response_model=SongScore)
async def import_lyrics_text(request: LyricsImportRequest) -> SongScore:
    return request.score.model_copy(update={"lyrics": import_text(request.content, request.language)})

@app.post("/scores/lyrics/import-lrc", response_model=SongScore)
async def import_lyrics_lrc(request: LyricsImportRequest) -> SongScore:
    return request.score.model_copy(update={"lyrics": import_lrc(request.content, request.language)})

@app.post("/scores/lrc", response_class=PlainTextResponse)
async def export_lrc_score(score: SongScore) -> str:
    if score.lyrics is None:
        raise HTTPException(status_code=400, detail="Score has no lyrics")
    return export_lrc(score.lyrics)

@app.post("/scores/lyrics/distribute-timing", response_model=SongScore)
async def distribute_lyric_timing(score: SongScore) -> SongScore:
    if score.lyrics is None or not score.lyrics.lines:
        raise HTTPException(status_code=400, detail="Score has no lyric lines")
    duration = score.song.duration_seconds / len(score.lyrics.lines)
    lines = [line.model_copy(update={"start": index * duration, "end": (index + 1) * duration, "edited": True}) for index, line in enumerate(score.lyrics.lines)]
    return score.model_copy(update={"lyrics": score.lyrics.model_copy(update={"lines": lines, "revision": score.lyrics.revision + 1})})


@app.post("/scores/lyrics/fit-timing-to-bars", response_model=SongScore)
async def fit_lyric_timing_to_bars(score: SongScore) -> SongScore:
    """Create editable line timing suggestions from detected musical boundaries.

    This is structural assistance, not lyric recognition or forced alignment.
    It uses measure starts where there are enough of them, then beat starts,
    and safely falls back to even timing for very short analyses.
    """
    if score.lyrics is None or not score.lyrics.lines:
        raise HTTPException(status_code=400, detail="Score has no lyric lines")
    line_count = len(score.lyrics.lines)
    measure_starts = sorted({beat.time for beat in score.beats if beat.beat == 1})
    beat_starts = sorted({beat.time for beat in score.beats})
    anchors = measure_starts if len(measure_starts) >= line_count else beat_starts if len(beat_starts) >= line_count else []
    if not anchors:
        return await distribute_lyric_timing(score)

    def boundary(index: int) -> float:
        anchor_index = (index * len(anchors)) // line_count
        return anchors[anchor_index] if anchor_index < len(anchors) else score.song.duration_seconds

    lines = [
        line.model_copy(update={
            "start": boundary(index),
            "end": boundary(index + 1) if index + 1 < line_count else score.song.duration_seconds,
            "confidence": min(line.confidence, 0.55),
            "origin": "alignment",
            "edited": True,
        })
        for index, line in enumerate(score.lyrics.lines)
    ]
    lyrics = score.lyrics.model_copy(update={"lines": lines, "revision": score.lyrics.revision + 1})
    return score.model_copy(update={"lyrics": lyrics})

class LyricTimingRequest(BaseModel):
    score: SongScore
    line_id: str
    start: float | None = Field(default=None, ge=0)
    end: float | None = Field(default=None, ge=0)

@app.post("/scores/lyrics/timing", response_model=SongScore)
async def update_lyric_timing(request: LyricTimingRequest) -> SongScore:
    if request.score.lyrics is None:
        raise HTTPException(status_code=400, detail="Score has no lyrics")
    updated = []
    found = False
    for line in request.score.lyrics.lines:
        if line.id == request.line_id:
            found = True
            start = request.start if request.start is not None else line.start
            end = request.end if request.end is not None else line.end
            if start is not None and end is not None and end < start:
                raise HTTPException(status_code=422, detail="Lyric end must not precede start")
            updated.append(line.model_copy(update={"start": start, "end": end, "edited": True}))
        else:
            updated.append(line)
    if not found:
        raise HTTPException(status_code=404, detail="Lyric line not found")
    lyrics = request.score.lyrics.model_copy(update={"lines": updated, "revision": request.score.lyrics.revision + 1})
    return request.score.model_copy(update={"lyrics": lyrics})

@app.get("/chord-voicings", response_model=list[ChordVoicing])
async def get_chord_voicings(symbol: str, capo: int = 0, max_fret: int = 15) -> list[ChordVoicing]:
    return ChordVoicingProvider().get(symbol, capo=capo, max_fret=max_fret)

class CapoRecommendationRequest(BaseModel):
    score: SongScore
    max_capo: int = Field(default=8, ge=0, le=12)
    preferred_fret: int | None = Field(default=None, ge=0, le=24)

@app.post("/scores/capo-recommendations", response_model=list[CapoRecommendation])
async def capo_recommendations(request: CapoRecommendationRequest) -> list[CapoRecommendation]:
    from .analyzers.worker import run_blocking_analysis
    try:
        return await run_blocking_analysis(CapoAdvisor().recommend, request.score, request.max_capo, request.preferred_fret)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

class ChordSimplificationRequest(BaseModel):
    score: SongScore
    level: Literal["simple", "standard"]


@app.post("/scores/chord-simplification", tags=["Scores"], summary="Preview a whole-song simplified chord candidate")
async def chord_simplification(request: ChordSimplificationRequest):
    from .services.chord_simplification import plan_chord_simplification
    return plan_chord_simplification(request.score, ChordComplexity(request.level))


@app.post("/scores/optimize-voicings", response_model=SongScore)
async def optimize_voicings(score: SongScore) -> SongScore:
    return SongVoicingOptimizer().optimize(score)


@app.get("/examples/little-hands", response_model=SongScore, tags=["Scores"])
async def little_hands_example() -> SongScore:
    """Portable chord-only example; contains no audio or local revision/job IDs."""
    return SongScore.model_validate_json((Path(__file__).resolve().parent.parent / "examples" / "little-hands.json").read_text())
