import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path

from ..models.score import SongScore


class RevisionStore:
    """SQLite persistence for score revisions; no external database dependency."""

    def __init__(self, root_dir: Path):
        root_dir.mkdir(parents=True, exist_ok=True)
        self.database_path = root_dir / "guitarscribe.sqlite3"
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.database_path)
        connection.row_factory = sqlite3.Row
        return connection

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS scores (
                    id TEXT PRIMARY KEY,
                    payload TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS revisions (
                    id TEXT PRIMARY KEY,
                    score_id TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (score_id) REFERENCES scores(id)
                );
                CREATE INDEX IF NOT EXISTS revisions_score_id_idx ON revisions(score_id);
                """
            )

    def save(self, score: SongScore, revision_id: str | None = None) -> str:
        resolved_id = revision_id or str(uuid.uuid4())
        now = datetime.now(timezone.utc).isoformat()
        payload = score.model_dump_json()
        with self._connect() as connection:
            connection.execute(
                "INSERT INTO scores(id, payload, updated_at) VALUES (?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at",
                (resolved_id, payload, now),
            )
            connection.execute(
                "INSERT INTO revisions(id, score_id, payload, created_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, created_at=excluded.created_at",
                (resolved_id, resolved_id, payload, now),
            )
            self._point_job(connection, score, resolved_id, now)
        return resolved_id

    def load(self, revision_id: str) -> SongScore:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT payload FROM revisions WHERE id = ?", (revision_id,)
            ).fetchone()
        if row is None:
            raise FileNotFoundError(f"Revision not found: {revision_id}")
        return SongScore.model_validate_json(row["payload"])

    def fork(self, revision_id: str, score: SongScore) -> str:
        """Persist an immutable successor while retaining the parent revision."""
        next_revision_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc).isoformat()
        payload = score.model_dump_json()
        with self._connect() as connection:
            parent = connection.execute(
                "SELECT score_id FROM revisions WHERE id = ?", (revision_id,)
            ).fetchone()
            if parent is None:
                raise FileNotFoundError(f"Revision not found: {revision_id}")
            score_id = parent["score_id"]
            connection.execute(
                "UPDATE scores SET payload = ?, updated_at = ? WHERE id = ?",
                (payload, now, score_id),
            )
            connection.execute(
                "INSERT INTO revisions(id, score_id, payload, created_at) VALUES (?, ?, ?, ?)",
                (next_revision_id, score_id, payload, now),
            )
            self._point_job(connection, score, next_revision_id, now)
        return next_revision_id

    @staticmethod
    def source_job_id(score: SongScore) -> str | None:
        """The analysed song a score belongs to (same rule as the frontend's sourceJobId)."""
        params = score.provenance.parameters or {}
        job = params.get("candidate_source_job_id") or params.get("analysis_source_job_id")
        return job if isinstance(job, str) and job else None

    def _point_job(self, connection: sqlite3.Connection, score: SongScore, revision_id: str, now: str) -> None:
        job = self.source_job_id(score)
        if job is None:
            return
        # Created lazily on the first save, so an app release (restart only) leaves the database unchanged.
        connection.execute(
            "CREATE TABLE IF NOT EXISTS job_current_revisions ("
            "job_id TEXT PRIMARY KEY, revision_id TEXT NOT NULL, updated_at TEXT NOT NULL)"
        )
        connection.execute(
            "INSERT INTO job_current_revisions(job_id, revision_id, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(job_id) DO UPDATE SET revision_id=excluded.revision_id, updated_at=excluded.updated_at",
            (job, revision_id, now),
        )

    def current_revision(self, job_id: str) -> str | None:
        """Newest saved working score of a song, whichever view or device saved it."""
        with self._connect() as connection:
            if not connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='job_current_revisions'"
            ).fetchone():
                return None
            row = connection.execute(
                "SELECT revision_id FROM job_current_revisions WHERE job_id = ?", (job_id,)
            ).fetchone()
        return row["revision_id"] if row else None

    def history(self, revision_id: str) -> list[dict[str, str]]:
        with self._connect() as connection:
            parent = connection.execute("SELECT score_id FROM revisions WHERE id = ?", (revision_id,)).fetchone()
            if parent is None:
                raise FileNotFoundError(f"Revision not found: {revision_id}")
            rows = connection.execute("SELECT id, created_at FROM revisions WHERE score_id = ? ORDER BY created_at DESC LIMIT 50", (parent["score_id"],)).fetchall()
        return [dict(row) for row in rows]
