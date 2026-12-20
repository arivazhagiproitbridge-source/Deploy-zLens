from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.deps import Scope, scope
from app.database.connection import user_db
from app.schemas.analytics import HeatmapData, HeatmapPage, ScrollRow
from app.services import analytics_service as an

router = APIRouter(tags=["Heatmaps & scroll depth"])


def _single_site(sc: Scope) -> None:
    if sc.site is None:
        raise HTTPException(422, "Select a single website (website_id is required)")


@router.get("/api/heatmaps/pages", response_model=list[HeatmapPage], summary="Pages that have click data")
def heatmap_pages(sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    _single_site(sc)
    return an.heatmap_pages(db, sc)


@router.get("/api/heatmaps", response_model=HeatmapData, summary="Aggregated click positions (as % of the page) for one page")
def heatmap(path: str = Query(..., min_length=1, max_length=500), device: str | None = Query(None, pattern="^(desktop|mobile|tablet)$"),
            sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    _single_site(sc)
    return an.heatmap_clicks(db, sc, path, device)


@router.get("/api/scroll-analytics", response_model=list[ScrollRow], summary="How far visitors scroll, per page")
def scroll_analytics(device: str | None = Query(None, pattern="^(desktop|mobile|tablet)$"), path: str | None = Query(None, max_length=500),
                     sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.scroll(db, sc, device, path)
