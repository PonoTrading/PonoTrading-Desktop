# Product usage privacy

Both PonoTrading Desktop build variants disable the inherited Hermes shared-metrics
collection, consent offers and transmission. No Nous endpoint is used, including
when an earlier upstream profile had opted in or configured a custom endpoint.
Desktop shared-metrics RPCs are intercepted locally before reaching any connected
gateway; model/provider requests remain normal user-directed connections. The
local gateway, CLI, as well as the built-in dashboard's consent API are disabled
for this purpose. Packaged update behavior remains functional, but its metric
recording and renderer-loss metric capture are not invoked. Startup latency is
not claimed or sent by the renderer; the native IPC only exposes a one-time
in-memory process-uptime value. Historical update receipts are not fetched or
acknowledged as sent. Existing historical
upstream metric files and settings are not migrated, uploaded or erased.

This is not a claim about a separately installed upstream Hermes gateway or a
provider's own handling of requests. Normal OAuth, model, market-data and
user-directed connector traffic is not product telemetry. PonoTrading has no
usage collection endpoint in this build, so there is no Pono sharing switch or
implicit consent. Any future option requires a separately reviewed destination
and documented data set, explicit opt-in (off by default), visible withdrawal,
and no retrospective collection or prompts, chat content, secrets, filenames,
trading records or personal data. Preserve upstream license and credits.

Developer verification: set `PONO_PRIVACY_TEST_SOURCE` to a clean verified
pre-transform upstream/overlay tree and run
`python -m unittest discover -s tests -p test_pono_privacy.py`.
Existing upstream metrics opt-in feature tests describe upstream behavior;
Pono intentionally does not offer or transmit that telemetry.
