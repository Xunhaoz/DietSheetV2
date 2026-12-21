import io
import os
import tempfile
from pathlib import Path
from uuid import UUID

from PIL import Image, ImageOps, UnidentifiedImageError

from app.errors import InvalidInputError, PayloadTooLargeError, UnsupportedMediaTypeError

MAX_LONG_EDGE = 1024
JPEG_QUALITY = 85
ALLOWED_RATIOS: tuple[tuple[int, int], ...] = (
    (3, 4),
    (4, 3),
    (9, 16),
    (16, 9),
)


def _matches_allowed_ratio(width: int, height: int) -> bool:
    if width <= 0 or height <= 0:
        return False
    actual = width / height
    for rw, rh in ALLOWED_RATIOS:
        expected = rw / rh
        # Allow small rounding tolerance (~2%) from client-side resizing.
        if abs(actual - expected) / expected <= 0.02:
            return True
    return False


def get_photo_path(photo_dir: Path, meal_id: UUID) -> Path:
    return photo_dir / f"{meal_id}.jpg"


def process_and_save_photo(data: bytes, photo_dir: Path, meal_id: UUID, max_bytes: int) -> Path:
    """Validate photo format & aspect ratio (3:4, 4:3, 16:9, 9:16), strip EXIF, resize, save."""
    if not data:
        raise InvalidInputError("empty_image", "Uploaded photo is empty")
    if len(data) > max_bytes:
        raise PayloadTooLargeError(
            "image_too_large",
            f"Photo exceeds maximum size of {max_bytes} bytes",
        )

    try:
        opened = Image.open(io.BytesIO(data))
    except UnidentifiedImageError as exc:
        raise UnsupportedMediaTypeError(
            "unsupported_image_format",
            "Uploaded file is not a supported image",
        ) from exc
    except Image.DecompressionBombError as exc:
        raise PayloadTooLargeError(
            "image_too_large",
            "Photo dimensions are too large to process",
        ) from exc
    except OSError as exc:
        raise InvalidInputError("corrupt_image", "Image data is corrupt") from exc

    with opened:
        try:
            oriented = ImageOps.exif_transpose(opened)
            if not _matches_allowed_ratio(oriented.width, oriented.height):
                raise InvalidInputError(
                    "invalid_aspect_ratio",
                    "Photo aspect ratio must be 3:4, 4:3, 16:9, or 9:16",
                )
            rgb = oriented.convert("RGB")
            # Rebuild pixel-only image so EXIF/ICC/GPS metadata is completely stripped.
            clean = Image.frombytes("RGB", rgb.size, rgb.tobytes())
        except InvalidInputError:
            raise
        except Image.DecompressionBombError as exc:
            raise PayloadTooLargeError(
                "image_too_large",
                "Photo dimensions are too large to process",
            ) from exc
        except (OSError, SyntaxError, ValueError) as exc:
            raise InvalidInputError("corrupt_image", "Image data is corrupt") from exc

    if max(clean.width, clean.height) > MAX_LONG_EDGE:
        clean.thumbnail((MAX_LONG_EDGE, MAX_LONG_EDGE), Image.Resampling.LANCZOS)

    buffer = io.BytesIO()
    clean.save(buffer, format="JPEG", quality=JPEG_QUALITY, optimize=True)
    jpeg_bytes = buffer.getvalue()

    photo_dir.mkdir(parents=True, exist_ok=True)
    target = get_photo_path(photo_dir, meal_id)

    fd, tmp_name = tempfile.mkstemp(dir=photo_dir, prefix=f".{meal_id}-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as tmp_file:
            tmp_file.write(jpeg_bytes)
        os.replace(tmp_name, target)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise

    return target


def delete_photo(photo_dir: Path, meal_id: UUID) -> None:
    path = get_photo_path(photo_dir, meal_id)
    try:
        path.unlink()
    except FileNotFoundError:
        pass
