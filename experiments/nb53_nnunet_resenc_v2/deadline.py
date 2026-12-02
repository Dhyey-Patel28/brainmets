"""Timezone-aware graceful training deadline."""
from datetime import datetime, timezone
import os


def remaining_seconds(value=None):
    text = os.environ.get('NB53_DEADLINE', '') if value is None else value
    if not text: return None
    deadline = datetime.fromisoformat(text)
    if deadline.tzinfo is None or deadline.utcoffset() is None:
        raise ValueError('NB53_DEADLINE must include a timezone offset, e.g. 2026-11-30T14:30:00-05:00')
    return (deadline.astimezone(timezone.utc) - datetime.now(timezone.utc)).total_seconds()


def expired(value=None):
    seconds = remaining_seconds(value)
    return seconds is not None and seconds <= 0
