# Windows gateway startup: displayed brand and registration identity

Reviewed against PonoTrading Desktop review source e55241ec and pinned Hermes
Agent v1.0.0. The assembled Pono build already changes the gateway startup
banner, Windows Scheduled Task description and generated launchers' description
comment to **PonoTrading Gateway**. This is presentation, not a rename of a
registered Windows login item. Windows may still list Hermes_Gateway as its
registration/file name. Do not claim a renamed Windows startup application.

## Why a rename is not yet safe

- `hermes_cli/gateway_windows.py` uses `_TASK_NAME_DEFAULT = "Hermes_Gateway"`
  plus the profile suffix for the Scheduled Task, generated CMD/VBS launchers,
  and the Startup-folder VBS/CMD fallback. These names are used by install,
  status, repair, start, stop and uninstall. Its task installation deletes and
  recreates the registration; generated XML enables the task. Merely repeating
  install may thus overwrite an existing disabled setting.
- `hermes_cli/gateway_runtime_service.py::_windows_task_name(home)` separately
  derives the same name for runtime supervision/repair; `gateway.py` also has
  a legacy fallback name. `gateway_windows_legacy.py` decides whether pre-suffix
  launchers are owned using their home/launcher path, not a Pono install marker.
- Startup-folder identity is the filename. Renaming it is not a cosmetic change
  and may lose Windows' name-keyed startup approval/disabled state. A disabled
  scheduled task is still an existing registration. Query failure, missing
  permissions, malformed definitions or an ambiguous legacy name cannot prove
  absence or ownership.
- The application can share `HERMES_HOME` with another Hermes installation;
  neither a home path, profile suffix, brand description, nor a Hermes-named
  filename is proof of Pono ownership. No installer-specific durable owner
  identifier was established by the reviewed source.

The current presentation transformation intentionally leaves these registration
identifiers, launch commands, profile args, disabled state and existing login
entries unchanged. It never edits Task Scheduler, Startup folders or the registry.

## Acceptance contract for a future fresh Pono registration

1. Establish a durable Pono installer-owner ID independent of shared Hermes
   home/profile and unique across distinct installations. Bind it to canonical
   executable and launcher paths, verified user/SID and profile. Do not trust a
   marker derived solely from a filename, an environment variable, or a home.
2. Introduce one central Windows gateway identity resolver, used by every
   lifecycle, repair, supervision, uninstall and fallback consumer, with a
   PonoTrading Gateway display name and unique registration key. A fresh explicit
   install must prove absence of prior registrations for this owner, not just
   absence of the new name. On ambiguity or query failure, stop without writes.
3. Preserve exact prior enabled/disabled state, logon trigger, action arguments,
   working directory, principal and permissions. For a legacy candidate require
   positive Pono-specific ownership evidence before invoking any migration.
   Leave unknown, unrelated and other-Hermes registrations unchanged.
4. A migration requires a reversible staged plan, revalidation before mutation,
   atomic ownership/identity publication under a lock and rollback to the
   prior registration/approval state on every failure. Never enable a disabled
   item, create a second logon launcher, or wake/start a gateway merely to rename
   it. Do not infer setup authority from an app upgrade or status probe.
5. Use synthetic Windows lifecycle fixtures first: fresh installation,
   unchanged legacy installation, disabled Scheduled Task/Startup item,
   unrelated Hermes installation in same profile/home, multiple Pono installs,
   query denial, name collisions, and each partial-failure rollback. Then perform
   real Windows verification in an isolated test profile with explicit approval,
   never the user's active session. Only report a successful registration after
   readback of the exact task/launcher and disabled state.

Until these prerequisites are implemented and validated, existing and fresh
registration names remain the upstream compatibility identity. The visible
description is already branded. No forced migration is part of this review.
