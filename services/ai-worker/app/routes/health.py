from fastapi import APIRouter

from app.schemas import HealthResponse

router = APIRouter()


@router.get(
    "/health",
    response_model=HealthResponse,
    operation_id="getAiWorkerHealth",
    summary="Check AI worker process liveness",
    openapi_extra={"security": []},
    responses={
        200: {
            "description": "The AI worker process is responding.",
            "content": {
                "application/json": {"example": {"status": "ok", "service": "vaartiva-ai-worker"}}
            },
        }
    },
    description=(
        "Public process-level liveness check. It does not imply that models, databases, queues, "
        "or external providers are ready."
    ),
)
async def health() -> HealthResponse:
    return HealthResponse(status="ok", service="vaartiva-ai-worker")
