import secrets
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        extra="ignore",
        hide_input_in_errors=True,
    )

    database_url: str = "sqlite:///./data/dev.db"
    photo_dir: Path = Path("./data/photos")
    max_upload_bytes: int = Field(default=10 * 1024 * 1024, gt=0)
    auth_secret: SecretStr = Field(default_factory=lambda: SecretStr(secrets.token_hex(32)))
    gemini_api_key: SecretStr | None = None
    gemini_model: str = Field(
        default="gemini-3-flash-preview",
        min_length=1,
        max_length=200,
        pattern=r"^[A-Za-z0-9._-]+$",
    )
    gemini_mode: Literal["live", "fake"] = "live"
    gemini_retry_delay_seconds: float = Field(default=60.0, ge=0)
    gemini_max_retries: int = Field(default=10, ge=0)
    static_dir: Path | None = None
    log_level: str = "INFO"

    @field_validator("auth_secret", mode="before")
    @classmethod
    def _empty_auth_secret_fallback(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return SecretStr(secrets.token_hex(32))
        return value

    @field_validator("static_dir", mode="before")
    @classmethod
    def _empty_static_dir_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
