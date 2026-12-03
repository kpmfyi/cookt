"""deploy/ports.env is the one place cookt's local ports are set.

Shell scripts read it directly. Docker Compose, the backend defaults and the Vite proxy cannot,
so they repeat the numbers; these tests fail as soon as a copy drifts from ports.env.
"""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def ports() -> dict[str, int]:
    values = {}
    for line in (ROOT / "deploy/ports.env").read_text().splitlines():
        if line.strip() and not line.startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = int(value)
    return values


def test_ports_file_has_the_four_ports():
    assert set(ports()) == {"COOKT_LIVE_PORT", "COOKT_DEV_PORT", "COOKT_CHAT_PORT", "COOKT_EMBED_PORT"}
    assert len(set(ports().values())) == 4, "two services share a port"


def test_compose_fallbacks_match():
    compose = (ROOT / "compose.yaml").read_text()
    fallbacks = dict(re.findall(r"\$\{(COOKT_\w+_PORT):-(\d+)\}", compose))
    assert fallbacks, "compose.yaml no longer reads the port variables"
    for name, value in fallbacks.items():
        assert int(value) == ports()[name], f"compose.yaml fallback for {name}"


def test_backend_defaults_match():
    config = (ROOT / "backend/cookt/config.py").read_text()
    p = ports()
    assert f'os.getenv("COOKT_PORT", "{p["COOKT_LIVE_PORT"]}")' in config
    assert f'"http://127.0.0.1:{p["COOKT_CHAT_PORT"]}/v1"' in config
    assert f'"http://127.0.0.1:{p["COOKT_EMBED_PORT"]}/v1"' in config


def test_vite_dev_proxy_matches():
    vite = (ROOT / "frontend/vite.config.ts").read_text()
    assert f'"http://127.0.0.1:{ports()["COOKT_DEV_PORT"]}"' in vite


def test_scripts_have_no_port_literals():
    numbers = re.compile(r"\b(" + "|".join(str(v) for v in ports().values()) + r")\b")
    for script in ["deploy/macos/install.sh", "deploy/macos/check.sh", "scripts/dev.sh", "scripts/demo.sh"]:
        text = (ROOT / script).read_text()
        code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
        assert not numbers.search(code), f"{script} writes a port number instead of reading deploy/ports.env"
