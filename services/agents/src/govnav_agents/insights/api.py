"""HTTP routes for the insights feature."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from govnav_agents.agents.deps import Deps

router = APIRouter()


def setup(state: Any, deps: Deps) -> None:
    """Called once at start-up to attach this feature's services to ``app.state``."""
