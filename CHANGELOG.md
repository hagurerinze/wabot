## Location awareness
- Yuri can now know where the owner is, using the WiFi name of the bot laptop.
- WiFi names are set in .env (see .env.example). They are not in the code.
- If the place is not known, Yuri asks one time, up to 2 times for each network.
- The owner can tell the place in normal chat. Only the owner can set it.

## v2 (stable)

### Changed
- Persona is no longer included in the repo.
- Persona is now set by the owner locally, so it can be short and simple.

### Notes
- `persona.md` is not in the repo anymore. It stays on the owner's machine.
- To make your own persona, copy `persona.example.md` to `persona.md`, then edit it.
