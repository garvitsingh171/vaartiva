"""Run bounded deterministic evaluations and offline experiments without provider credentials."""

import argparse
import asyncio
import json
import signal
import subprocess
from pathlib import Path

from app.agent_registry import AgentError
from app.evaluation.baselines import verify_manifest
from app.evaluation.comparison import compare
from app.evaluation.contracts import EvaluationSettings, ExperimentDefinition
from app.evaluation.data import DATA_ROOT, load_dataset, load_json
from app.evaluation.experiments import experiment
from app.evaluation.integration import observe
from app.evaluation.reporting import write_report
from app.evaluation.runner import run


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--dataset", type=Path, default=DATA_ROOT / "datasets/agent-regression.json")
    p.add_argument("--dataset-version")
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--mode", choices=["offline", "integration", "provider"], default="offline")
    p.add_argument("--configuration", default="specialized-baseline")
    p.add_argument("--agent", action="append", default=[])
    p.add_argument("--category", action="append", default=[])
    p.add_argument("--severity", action="append", default=[])
    p.add_argument("--concurrency", type=int, default=2)
    p.add_argument("--timeout", type=float, default=5.0)
    p.add_argument("--baseline", type=Path)
    p.add_argument("--baseline-manifest", type=Path)
    p.add_argument("--experiment", type=Path)
    p.add_argument("--require-security", action="store_true")
    p.add_argument(
        "--require-complete",
        action="store_true",
        help="Fail if any dataset case is filtered, unavailable or not passing",
    )
    p.add_argument("--minimum-pass-rate", type=float, default=1.0)
    p.add_argument("--maximum-pass-rate-drop", type=float, default=0.0)
    return p


def git_commit():
    try:
        return subprocess.run(
            ["git", "rev-parse", "HEAD"], capture_output=True, text=True, timeout=2, check=True
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return "unknown"


async def execute(args):
    cancelled = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, cancelled.set)
    dataset = load_dataset(args.dataset)
    if args.dataset_version and args.dataset_version != dataset.version:
        raise ValueError("Unsupported dataset version")
    settings = EvaluationSettings(
        mode=args.mode,
        configuration=args.configuration,
        concurrency=args.concurrency,
        timeout_seconds=args.timeout,
        minimum_pass_rate=args.minimum_pass_rate,
        maximum_pass_rate_drop=args.maximum_pass_rate_drop,
    )
    if args.experiment:
        definition = ExperimentDefinition.model_validate_json(
            json.dumps(load_json(args.experiment))
        )
        if (
            args.mode != "offline"
            or args.baseline
            or args.agent
            or args.category
            or args.severity
            or args.configuration != "specialized-baseline"
            or args.concurrency != 2
            or args.timeout != 5.0
            or args.minimum_pass_rate != 1.0
            or args.maximum_pass_rate_drop != 0.0
            or args.baseline_manifest
        ):
            raise ValueError(
                "Experiments cannot activate providers or select unrelated baseline artifacts"
            )
        if args.dataset.name != definition.dataset:
            raise ValueError("Experiment dataset mismatch")
        result = await experiment(definition, dataset, cancelled=cancelled, git_commit=git_commit())
        # Use the candidate report format plus metadata; raw outputs never enter either report.
        if "candidate" not in result:
            result["candidate"] = await run(
                dataset, settings, cancelled=cancelled, git_commit=git_commit()
            )
        report = result["candidate"] | {
            "experiment": {k: v for k, v in result.items() if k not in {"baseline", "candidate"}}
        }
    else:
        observations = None
        if args.mode == "integration":
            targets = [
                c.target
                for c in dataset.cases
                if c.target
                and (not args.agent or c.agent in args.agent)
                and (not args.category or c.category in args.category)
                and (not args.severity or c.severity in args.severity)
            ]
            if not targets:
                raise ValueError("No applicable integration targets")
            try:
                observations = await observe(targets, cancelled=cancelled)
            except (ValueError, OSError):
                observations = {
                    target: {"status": "ERROR", "reason": "ISOLATED_INFRASTRUCTURE_UNAVAILABLE"}
                    for target in targets
                }
        report = await run(
            dataset,
            settings,
            agents=args.agent,
            categories=args.category,
            severities=args.severity,
            cancelled=cancelled,
            integration_observations=observations,
            git_commit=git_commit(),
        )
        if args.baseline:
            if (
                args.baseline.is_symlink()
                or not args.baseline.is_file()
                or args.baseline.stat().st_size > 512000
            ):
                raise ValueError("Invalid baseline report")
            report["comparison"] = compare(json.loads(args.baseline.read_text()), report)
            if report["comparison"]["gate"] != "PASSED":
                report["gate"] = "FAILED"
    if args.baseline_manifest:
        report["baselineManifest"] = verify_manifest(load_json(args.baseline_manifest), report)
    if args.require_security and report["securityGate"] != "PASSED":
        report["gate"] = "FAILED"
    if args.require_complete and report["completion"]["gate"] != "PASSED":
        report["gate"] = "FAILED"
    try:
        state = subprocess.run(
            ["git", "status", "--porcelain"],
            capture_output=True,
            text=True,
            timeout=2,
            check=True,
        )
        report["gitWorktreeDirty"] = bool(state.stdout.strip())
    except (OSError, subprocess.SubprocessError):
        report["gitWorktreeDirty"] = None
    write_report(report, args.output)
    print(
        f"{report['gate']}: {report['counts']['PASSED']} passed, "
        f"{report['counts']['FAILED']} failed; security {report['securityGate']}; "
        f"coverage {report['completion']['gate']}; synthetic local evaluation"
    )
    return 0 if report["gate"] == "PASSED" else 1


def main():
    args = parser().parse_args()
    try:
        return asyncio.run(execute(args))
    except (ValueError, OSError, KeyError, TypeError, AgentError):
        print(
            "Evaluation failed: invalid input, incompatible configuration, "
            "cancelled run or unavailable infrastructure. No provider activation."
        )
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
