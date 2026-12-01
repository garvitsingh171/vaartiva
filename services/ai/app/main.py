from fastapi import FastAPI

from app.config import Settings
from app.routes.health import router as health_router


def create_app(settings: Settings | None = None) -> FastAPI:
    application_settings = settings if settings is not None else Settings()
    documentation_enabled = application_settings.ai_worker_env != "production"

    app = FastAPI(
        title="Vaartiva AI Worker",
        version="0.1.0",
        debug=False,
        docs_url="/docs" if documentation_enabled else None,
        redoc_url="/redoc" if documentation_enabled else None,
        openapi_url="/openapi.json" if documentation_enabled else None,
    )
    app.state.settings = application_settings
    app.include_router(health_router)
    return app
