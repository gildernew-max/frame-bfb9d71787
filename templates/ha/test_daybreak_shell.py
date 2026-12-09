#!/usr/bin/env python3
"""Render shell_command values the way Home Assistant 2026.7 executes them.

The first whitespace token is the program and is not a template. The rest is
rendered, then shlex-split, with no shell. A command that still contains '{%'
would be executed as that text (the live failure was program '{%-').
"""

import re
import shlex
import sys

import yaml
from jinja2 import Environment, StrictUndefined

YAML_PATH = "templates/ha/daybreak_home.yaml"


class Loader(yaml.SafeLoader):
    pass


def _secret(loader, node):
    return loader.construct_scalar(node)


Loader.add_constructor("!secret", _secret)


class ShellPlanError(Exception):
    pass


def fail(msg):
    print("FAIL:", msg)
    sys.exit(1)


def ha_exec_plan(command, variables):
    text = command.strip()
    if "\n" in text:
        raise ShellPlanError("shell_command is not a single line: %r" % text[:80])
    if "{%" in text or text.startswith("{"):
        raise ShellPlanError("shell_command still contains a Jinja block: %r" % text[:80])
    program, _, args = text.partition(" ")
    if not re.fullmatch(r"[A-Za-z0-9_./+-]+", program):
        raise ShellPlanError("first token is not a literal program: %r" % program)
    env = Environment(undefined=StrictUndefined)
    rendered = env.from_string(args).render(**variables) if args else ""
    if "{%" in rendered or "{{" in rendered:
        raise ShellPlanError("template left after render: %r" % rendered[:120])
    return [program] + shlex.split(rendered)


def main():
    with open(YAML_PATH, encoding="utf-8") as fh:
        doc = yaml.load(fh, Loader=Loader)
    commands = doc["shell_command"]
    if set(commands) != {"daybreak_cams_mkdir", "daybreak_cam_mark", "daybreak_home_write"}:
        fail("unexpected shell commands: %s" % sorted(commands))

    try:
        mkdir_argv = ha_exec_plan(commands["daybreak_cams_mkdir"], {})
        mark_argv = ha_exec_plan(commands["daybreak_cam_mark"], {"slug": "front_door"})
        payload = "abc+def/ghi="
        write_argv = ha_exec_plan(commands["daybreak_home_write"], {"payload": payload})
    except ShellPlanError as err:
        fail(str(err))
    if mkdir_argv != ["mkdir", "-p", "/config/www/daybreak-cams"]:
        fail("mkdir argv %r" % mkdir_argv)
    if mark_argv != [
        "python3",
        "/config/scripts/daybreak_home_write.py",
        "--mark",
        "front_door",
    ]:
        fail("mark argv %r" % mark_argv)
    if write_argv != ["python3", "/config/scripts/daybreak_home_write.py", payload]:
        fail("write argv %r" % write_argv)

    try:
        ha_exec_plan("{%- set up = 1 %} python3 /config/scripts/daybreak_home_write.py", {})
    except ShellPlanError:
        pass
    else:
        fail("a Jinja-leading command was accepted")

    publish = doc["script"]["daybreak_home_publish"]["sequence"]
    calls_shell = False
    for step in publish:
        action = step.get("action") if isinstance(step, dict) else None
        if action == "shell_command.daybreak_home_write":
            calls_shell = True
            if step.get("data", {}).get("payload") != "{{ payload }}":
                fail("publish must pass only {{ payload }}")
    if not calls_shell:
        fail("publish script does not call the writer")

    text = open(YAML_PATH, encoding="utf-8").read()
    if "light.elgato_key_light_mini_f884" in text:
        fail("mini light should be removed from the package")
    if "light.elgato_cw30k1a04430" not in text or "light.elgato_key_light_7897" not in text:
        fail("the two kept lights are missing")
    hook = doc["automation"][2]

    def branch_actions(seq):
        found = []
        for step in seq or []:
            if not isinstance(step, dict):
                continue
            if step.get("action"):
                found.append(step["action"])
            repeat = step.get("repeat") or {}
            if repeat.get("for_each"):
                found.append("for_each:" + str(repeat.get("for_each")))
            found.extend(branch_actions(repeat.get("sequence")))
            for nested in step.get("choose") or []:
                found.extend(branch_actions(nested.get("sequence")))
        return found

    seen = {}
    for step in hook["actions"]:
        for branch in step.get("choose") or []:
            cond = ""
            for item in branch.get("conditions") or []:
                cond += item.get("value_template") or ""
            seen[cond] = branch_actions(branch.get("sequence"))
    checks = [
        ("snapshot_all", "script.daybreak_snapshot_all"),
        ("action == 'snapshot'", "script.daybreak_snapshot_one"),
        ("action == 'toggle_light'", "light.toggle"),
        ("action == 'set_light'", "light.turn_on"),
        ("action == 'light_on'", "light.turn_on"),
        ("action == 'light_off'", "light.turn_off"),
        ("action == 'lights_all_on'", "light.turn_on"),
        ("action == 'lights_all_off'", "light.turn_off"),
    ]
    for needle, action in checks:
        matched = [acts for cond, acts in seen.items() if needle in cond]
        if not matched or action not in matched[0]:
            fail("webhook missing %s -> %s" % (needle, action))
        if needle in ("action == 'light_on'", "action == 'light_off'", "action == 'toggle_light'"):
            if "body.entity_id in allowed" not in "".join(k for k in seen if needle in k):
                fail("%s must stay inside the allowed list" % needle)
        if needle in ("action == 'lights_all_on'", "action == 'lights_all_off'"):
            if "for_each:{{ allowed }}" not in matched[0]:
                fail("%s must iterate the allowed lights" % needle)
    home = open("templates/home.html", encoding="utf-8").read()
    if "snapshot_all" not in home or "Update all cameras" not in home:
        fail("page does not offer update-all")
    if 'data-act="snap"' in home:
        fail("per-camera update button is still rendered")
    for bit in ('data-act="light-on"', 'data-act="light-off"'):
        if bit not in home:
            fail("page missing %s" % bit)
    for bit in ('data-act="lights-all-on"', 'data-act="lights-all-off"', "All On", "All Off", 'id="light-bar"', ">Lights</h2>"):
        if bit in home:
            fail("lights bar still on the page: %s" % bit)
    if 'data-act="toggle"' in home:
        fail("light card still uses a single toggle")
    print("shell commands ok")


if __name__ == "__main__":
    main()
