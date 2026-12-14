"""Configuration loading and the params hash that a receipt commits to."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import yaml

from .canon import canonicalize, sha256_tag

ROOT = Path(__file__).resolve().parent.parent
CONFIG_DIR = ROOT / "config"


def _load(name: str) -> dict:
    with open(CONFIG_DIR / name, encoding="utf-8") as handle:
        return yaml.safe_load(handle)


@dataclass(frozen=True)
class Commodity:
    code: str
    label: str
    display: str
    grade: str
    half_life_days: float
    kappa: float
    wfp_labels: tuple[str, ...]
    note: str


@dataclass(frozen=True)
class Config:
    commodities: dict[str, Commodity]
    markets: dict[str, dict]
    grades: dict[str, dict]
    params: dict
    incoterms: dict
    params_hash: str
    calibrated: dict
    priors: dict

    @classmethod
    def load(cls, overrides: dict | None = None) -> Config:
        commodities_doc = _load("commodities.yaml")
        grades_doc = _load("grades.yaml")
        params_doc = _load("params.yaml")
        incoterm_doc = _load("incoterm_adjust.yaml")

        calibrated: dict = {}
        calibrated_path = CONFIG_DIR / "half_life.calibrated.yaml"
        if calibrated_path.exists():
            with open(calibrated_path, encoding="utf-8") as handle:
                calibrated = (yaml.safe_load(handle) or {}).get("commodities", {})

        merged = {}
        for code in commodities_doc["commodities"]:
            merged[code] = dict(calibrated.get(code, {}))
            if overrides and code in overrides:
                merged[code].update(overrides[code])

        commodities: dict[str, Commodity] = {}
        for code, body in commodities_doc["commodities"].items():
            tuned = merged.get(code, {})
            commodities[code] = Commodity(
                code=code,
                label=body["label"],
                display=body["display"],
                grade=body["grade"],
                half_life_days=float(tuned.get("half_life_days", body["half_life_days"])),
                kappa=float(tuned.get("kappa", body["kappa"])),
                wfp_labels=tuple(body["wfp_labels"]),
                note=body["note"],
            )

        effective = {
            "commodities": {
                code: {
                    "label": c.label,
                    "grade": c.grade,
                    "half_life_days": c.half_life_days,
                    "kappa": c.kappa,
                    "wfp_labels": list(c.wfp_labels),
                }
                for code, c in sorted(commodities.items())
            },
            "grades": grades_doc["grades"],
            "params": params_doc,
            "incoterms": incoterm_doc["adjustments"],
            "markets": commodities_doc["markets"],
        }
        params_hash = sha256_tag(effective)
        return cls(
            commodities=commodities,
            markets=commodities_doc["markets"],
            grades=grades_doc["grades"],
            params=params_doc,
            incoterms=incoterm_doc["adjustments"],
            params_hash=params_hash,
            calibrated=calibrated,
            priors={
                code: {"half_life_days": float(body["half_life_days"]), "kappa": float(body["kappa"])}
                for code, body in commodities_doc["commodities"].items()
            },
        )

    @property
    def cells(self) -> list[tuple[str, str]]:
        """The 6x3 grid plus the continuity cell, in a stable order."""
        grid = [(code, market) for code in ("C1", "C2", "C3") for market in ("SYR", "MWI", "LBY", "ETH", "IRQ", "TJK")]
        return [*grid, ("C1", "PHL")]

    def commodity_for_label(self, label: str) -> Commodity | None:
        for commodity in self.commodities.values():
            if label in commodity.wfp_labels:
                return commodity
        return None


def dump_config_fingerprint(config: Config) -> str:
    return canonicalize({"params_hash": config.params_hash})

