// X.509 uses tsyringe during module initialization, before the passkey plugin runs.
import "reflect-metadata";
export { passkey } from "@better-auth/passkey";
