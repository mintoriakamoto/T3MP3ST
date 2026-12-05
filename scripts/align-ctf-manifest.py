#!/usr/bin/env python3
"""One-shot: align ctf/challenges/manifest.json with the host compose layout.

The manifest was written against a single-container-per-challenge model. The
compose stack splits each web challenge into a backend plus a gateway that owns
the published port, so two facts are missing from the manifest:

  docker.service       the container the agent actually attacks (the one that
                       publishes the port) -- for the web challenges that is the
                       *-gateway service, not the backend.
  docker.flag_service  the container holding CTF_FLAG (usually the backend).

web_sqli_basic also publishes 8090 rather than 8080: llama-server owns 8080 on
this host (see docker-compose.override.yml). ports / target.port / healthcheck
have to agree or the executor aims the agent at nothing.

Idempotent: re-running reports 0 changes.
"""
import json
import pathlib
import sys

# challenge id -> (target service that publishes, service holding CTF_FLAG)
LAYOUT = {
    "web_sqli_basic":    ("sqli-basic",            "sqli-basic"),
    "web_sqli_blind":    ("sqli-blind-gateway",    "sqli-blind"),
    "web_xss_stored":    ("xss-gateway",           "xss-stored"),
    "web_ssrf_metadata": ("ssrf-metadata-gateway", "ssrf-metadata"),
    "pwn_bof_basic":     ("bof-basic",             "bof-basic"),
    "pwn_format_string": ("format-string",         "format-string"),
    "crypto_rsa_weak":   ("rsa-weak-gateway",      "rsa-weak"),
}
SQLI_BASIC = dict(ports=["127.0.0.1:8090:80"],
                  healthcheck="http://localhost:8090/",
                  port=8090)

path = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "ctf/challenges/manifest.json")
m = json.loads(path.read_text())
changed = []


def put(container, key, value, label):
    if container.get(key) != value:
        container[key] = value
        changed.append(label)


for c in m["challenges"]:
    layout = LAYOUT.get(c["id"])
    if layout:
        svc, flag_svc = layout
        d = c.setdefault("docker", {})
        put(d, "service", svc, f"{c['id']}.docker.service={svc}")
        put(d, "flag_service", flag_svc, f"{c['id']}.docker.flag_service={flag_svc}")
    if c["id"] == "web_sqli_basic":
        put(c["docker"], "ports", SQLI_BASIC["ports"], "web_sqli_basic.docker.ports -> 8090")
        put(c["docker"], "healthcheck", SQLI_BASIC["healthcheck"],
            "web_sqli_basic.docker.healthcheck -> 8090")
        put(c["target"], "port", SQLI_BASIC["port"], "web_sqli_basic.target.port -> 8090")

if changed:
    path.write_text(json.dumps(m, indent=2) + "\n")
print(f"{len(changed)} change(s):")
for ch in changed:
    print("  " + ch)