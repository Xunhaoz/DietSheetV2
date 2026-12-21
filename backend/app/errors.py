import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)


class AppError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class UnauthorizedError(AppError):
    def __init__(self, code: str = "unauthorized", message: str = "Invalid or missing token"):
        super().__init__(401, code, message)


class NotFoundError(AppError):
    def __init__(self, code: str = "not_found", message: str = "Resource not found"):
        super().__init__(404, code, message)


class PayloadTooLargeError(AppError):
    def __init__(self, code: str = "image_too_large", message: str = "Uploaded image is too large"):
        super().__init__(413, code, message)


class UnsupportedMediaTypeError(AppError):
    def __init__(
        self,
        code: str = "unsupported_image_format",
        message: str = "Uploaded file is not a supported image",
    ):
        super().__init__(415, code, message)


class InvalidInputError(AppError):
    def __init__(self, code: str = "invalid_input", message: str = "Invalid input"):
        super().__init__(422, code, message)


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message}},
    )


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return _error_response(exc.status_code, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        first = exc.errors()[0] if exc.errors() else {}
        loc = ".".join(str(part) for part in first.get("loc", ()) if part != "body")
        msg = first.get("msg", "Request validation failed")
        detail = f"{loc}: {msg}" if loc else msg
        return _error_response(422, "invalid_request", detail)

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code_map = {
            404: "not_found",
            405: "method_not_allowed",
        }
        code = code_map.get(exc.status_code, "http_error")
        message = str(exc.detail) if exc.detail else "Request failed"
        return _error_response(exc.status_code, code, message)

    @app.exception_handler(OperationalError)
    async def handle_db_error(_request: Request, exc: OperationalError) -> JSONResponse:
        logger.error("Database operational error: %s", type(exc).__name__)
        return _error_response(503, "unavailable", "Database is temporarily unavailable")

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.error("Unhandled exception: %s", type(exc).__name__)
        return _error_response(500, "internal_error", "An unexpected error occurred")
