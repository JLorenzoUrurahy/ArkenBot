# WhatsApp through Evolution API

ArkenBot can run [Evolution API](https://github.com/EvolutionAPI/evolution-api)
beside its server, on the same machine, to connect WhatsApp numbers. Its own
console is where you link a number (scan the QR code with the phone) and manage
its session. In ArkenBot, **Settings → WhatsApp → Open the WhatsApp console**
takes an admin there.

This is the Docker install of [docs/deploy-vps.md](deploy-vps.md) (path B).

## Credit and licence

Evolution API is made by Evolution Foundation and licensed under the Apache
License 2.0 with additional conditions. ArkenBot runs it unchanged, from its
published image, and shows its console as it is, with its own logo and
copyright. The Settings row names it, as its licence asks of a product that
uses it. See its
[LICENSE](https://github.com/EvolutionAPI/evolution-api/blob/main/LICENSE).

## Turn it on

In the deploy folder, add three lines to `.env`:

```sh
EVOLUTION_API_KEY=<run: openssl rand -hex 32>
EVOLUTION_DB_PASSWORD=<run: openssl rand -hex 16>
OMB_EVOLUTION_URL=https://YOUR_DOMAIN:8443/manager
```

Then start everything with the `whatsapp` profile:

```sh
docker compose --profile whatsapp up -d --build
docker compose --profile whatsapp ps     # evolution "running", evolution-db "healthy"
```

Port 8443 must be open in the server's firewall, as 80 and 443 are.

Open Settings in ArkenBot and press **Open the WhatsApp console**. The console
asks for its server address (`https://YOUR_DOMAIN:8443`) and its API key (the
`EVOLUTION_API_KEY` above). Create an instance, then scan its QR code from the
phone: WhatsApp → Settings → Linked devices → Link a device. It shows there as
"ArkenBot".

## Who can reach it

- **The console** is on port 8443 of the same name, behind Caddy. Before any
  request reaches it, Caddy asks the ArkenBot server whether the browser holds a
  signed-in **admin** session (`/api/evolution/gate`). Anyone else is sent to the
  sign-in page. Members who may only chat never get through.
- **The console's API key** is still asked for after that: two locks, not one.
  The container refuses to start with a key shorter than 32 characters.
- **The Evolution API** answers on the Compose network only. Nothing outside
  the server reaches it except through the console's gate.
- Evolution's telemetry is off.

## Keep in mind

- Evolution API usually connects as WhatsApp Web does, which is not WhatsApp's
  official API. WhatsApp can ban numbers that behave like robots. For messages
  to customers at volume, use WhatsApp's official Cloud API, which Evolution
  API also supports.
- Updating: change `EVOLUTION_IMAGE` in `.env` to a newer
  `evoapicloud/evolution-api` tag, then
  `docker compose --profile whatsapp up -d`. Read its release notes first.
- Its data lives in the `evolution_instances` and `evolution_db` volumes.
  Back them up with the rest (docs/deploy-vps.md).
- Turning it off: `docker compose --profile whatsapp stop evolution evolution-db`,
  and empty `OMB_EVOLUTION_URL` so the Settings row goes away.
