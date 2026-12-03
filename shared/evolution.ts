/** The WhatsApp console: Evolution API, run beside this server (deploy/docker-compose.yml, profile "whatsapp"). */
export const EVOLUTION_ROUTE = "/api/evolution";
/** Caddy asks this before it lets a request through to the console. */
export const EVOLUTION_GATE_ROUTE = "/api/evolution/gate";

export interface EvolutionAnswer {
  /** The console's address, or null when this server runs no WhatsApp console. */
  url: string | null;
}
