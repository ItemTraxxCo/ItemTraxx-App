import { credentialFetch } from "./credentialFetch.ts";

globalThis.fetch = credentialFetch;
