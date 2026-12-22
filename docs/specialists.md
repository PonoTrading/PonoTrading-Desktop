# Trading specialist profiles

The included catalog creates actual Hermes profiles with independent chats, skills and SOUL instructions.
In an assembled development tree, run the following with the same Python environment and Hermes home
as the desktop backend:

```
python pono_specialists.py
python pono_specialists.py --apply
```

The first command only lists the templates. The second creates the five missing profiles, keeping
existing profiles and their customizations intact. Optionally pass one or more exact IDs from the list
after `--apply` to create only those profiles. Select the profile in the existing Desktop agent switcher;
if it was open during setup, allow the profile roster to refresh. No conversation is auto-started.

The specialist profile does not pick a provider or set a model. Select your model in the existing
Hermes settings when you want AI help. Normal Hermes auth and tool permissions continue to apply.
The setup does not copy credentials, create bots on messaging platforms, add schedulers, or install
plugins. Use the native Price History, Research, Journal and Ledger features for local calculations
without a model. The skills provide workflows for user-selected data; their prompts are not a new
security boundary or authorization to read the private native database.
