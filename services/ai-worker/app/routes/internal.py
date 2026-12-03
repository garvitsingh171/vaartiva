from typing import Annotated

from fastapi import APIRouter, Depends

from app.schemas import HealthResponse
from app.security.service_auth import ServicePrincipal, authenticate

router = APIRouter()


@router.get(
    "/internal/connectivity",
    response_model=HealthResponse,
    operation_id="getAiWorkerConnectivity",
    summary="Check authenticated service connectivity",
)
async def connectivity(
    _principal: Annotated[ServicePrincipal, Depends(authenticate)],
) -> HealthResponse:
    return HealthResponse(status="ok", service="vaartiva-ai-worker")
