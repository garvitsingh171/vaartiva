from fastapi import FastAPI

from app.config import Settings
from app.routes.embeddings import router as embeddings_router
from app.routes.health import router as health_router
from app.routes.internal import router as internal_router
from app.routes.knowledge import router as knowledge_router
from app.security.service_auth import load_keys


def create_app(settings: Settings | None = None) -> FastAPI:
    application_settings = settings if settings is not None else Settings()
    if (
        application_settings.ai_worker_env == "production"
        and not application_settings.service_auth_public_keys
    ):
        raise ValueError("Production requires service authentication public keys")
    documentation_enabled = application_settings.ai_worker_env != "production"

    app = FastAPI(
        title="Vaartiva AI Worker",
        version="0.1.0",
        debug=False,
        servers=[
            {"url": "http://127.0.0.1:8000", "description": "Local FastAPI development server"}
        ],
        docs_url="/docs" if documentation_enabled else None,
        redoc_url="/redoc" if documentation_enabled else None,
        openapi_url="/openapi.json" if documentation_enabled else None,
    )
    app.state.settings = application_settings
    app.state.service_keys = load_keys(application_settings.service_auth_public_keys)
    app.include_router(health_router)
    app.include_router(internal_router)
    app.include_router(knowledge_router)
    app.include_router(embeddings_router)
    return app
