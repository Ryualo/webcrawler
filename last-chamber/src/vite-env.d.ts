/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Origin of the Worker when the client is hosted somewhere else. Empty = same origin. */
  readonly VITE_API_BASE?: string;
}
