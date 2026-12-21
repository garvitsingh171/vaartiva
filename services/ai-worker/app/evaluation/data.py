"""Bounded local loading and deterministic logical fixture identities."""

import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from app.agent_configuration import digest
from app.evaluation.contracts import Dataset

DATA_ROOT = Path(__file__).resolve().parents[2] / "evaluation"


def load_json(path: Path, *, root: Path = DATA_ROOT):
    resolved, allowed = path.resolve(), root.resolve()
    if (
        not resolved.is_relative_to(allowed)
        or path.is_symlink()
        or resolved.suffix != ".json"
        or not resolved.is_file()
        or resolved.stat().st_size > 512000
    ):
        raise ValueError("Invalid bounded evaluation file")
    return json.loads(resolved.read_text(encoding="utf-8"))


def load_dataset(path: Path) -> Dataset:
    return Dataset.model_validate_json(json.dumps(load_json(path)))


def fixture_id(label: str):
    return uuid5(NAMESPACE_URL, "vaartiva-self-authored-evaluation-v1:" + label)


def dataset_digest(dataset: Dataset):
    return digest(dataset.model_dump(mode="json"))
