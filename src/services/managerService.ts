import { invokeEdgeFunction } from "./edgeFunctionClient";
import { getOrCreateDeviceSession } from "../utils/deviceSession";

export interface Layout {
  collapsed: boolean;
  shortcuts: string[];
}
export interface Update {
  id: string;
  created: string;
  author: string;
  text: string;
  photos: string[];
}
export async function managerRequest<T>(action: string, values: Record<string, unknown> = {}): Promise<T> {
  const result = await invokeEdgeFunction<{ data: T }>("crypto-broker", {
    method: "POST",
    body: { action, ...values, device_id: getOrCreateDeviceSession().deviceId },
  });
  if (!result.ok || !result.data?.data) throw new Error("Manager request failed");
  return result.data.data;
}
