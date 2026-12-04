"""HTTP routes for the offices feature.

* ``GET /v1/offices`` and ``GET /v1/offices/{id}`` (public): curated office records with
  the current queue status. Distances are computed in the browser, so the citizen's
  position never reaches the server.
* ``PUT /v1/officer/offices/{id}/queue`` (officer): the Counter view's Normal / Busy toggle.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Query, Request

from govnav_agents import paths
from govnav_agents.agents.deps import Deps
from govnav_agents.api.officer import OfficerDep
from govnav_agents.offices.places import PlacesClient
from govnav_agents.offices.queue import QueueBook
from govnav_agents.runtime import doc_store
from govnav_agents.schemas import Lang, Office, OfficeType, QueueUpdate

router = APIRouter()

OfficeId = Annotated[str, Path(max_length=64, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")]


def setup(state: Any, deps: Deps) -> None:
    """Called once at start-up to attach this feature's services to ``app.state``."""
    book = QueueBook(deps.kb, doc_store(deps.settings, "queue", paths.RUNTIME_DIR))
    book.load()
    state.queue_book = book
    state.places = PlacesClient(deps.settings.google_maps_api_key)


def _book(request: Request) -> QueueBook:
    book: QueueBook = request.app.state.queue_book
    return book


def _dump(office: Office) -> dict[str, Any]:
    return office.model_dump(by_alias=True, mode="json")


@router.get("/v1/offices")
async def list_offices(
    request: Request,
    procedure_id: Annotated[str | None, Query(alias="procedureId", max_length=64)] = None,
    office_type: Annotated[OfficeType | None, Query(alias="type")] = None,
) -> dict[str, Any]:
    book = _book(request)
    rows = book.kb.offices_for(procedure_id, office_type=office_type)
    items = [_dump(o) for o, _ in rows]  # kb applies QueueBook.view
    return {"items": items, "count": len(items)}


@router.get("/v1/offices/{office_id}")
async def get_office(
    office_id: OfficeId,
    request: Request,
    lang: Annotated[Lang, Query()] = Lang.EN,
) -> dict[str, Any]:
    book = _book(request)
    office = book.kb.get_office(office_id)
    if office is None:
        raise HTTPException(status_code=404, detail="office not found")
    body = _dump(office)
    places: PlacesClient = request.app.state.places
    info = await places.get(office.place_id, lang.value)
    if info is not None:
        body["places"] = info.model_dump(by_alias=True, mode="json")
    return body


@router.put("/v1/officer/offices/{office_id}/queue")
async def set_queue(
    office_id: OfficeId, body: QueueUpdate, request: Request, officer: OfficerDep
) -> dict[str, Any]:
    try:
        office = _book(request).set(office_id, body.status, officer.name)
    except KeyError:
        raise HTTPException(status_code=404, detail="office not found") from None
    return _dump(office)
