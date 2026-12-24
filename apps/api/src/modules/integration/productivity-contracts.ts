import type { Json } from '@vaartiva/contracts/connectors';
import type { ProviderTransport } from './provider-http.js';
export const productivityIds = ['notion', 'google-drive', 'slack', 'jira', 'gmail'] as const;
export type ProductivityId = (typeof productivityIds)[number];
export const isProductivity = (id: string): id is ProductivityId =>
  productivityIds.some((value) => value === id);
export interface ProductivitySecret {
  accessToken: string;
  refreshToken?: string;
  scopes: string[];
  expiresAt: string;
  accountId: string;
  accountName: string;
}
export interface Resource {
  id: string;
  name: string;
  [key: string]: Json;
}
export interface ResourcePage {
  items: Resource[];
  nextPage: string | null;
}
export interface ProductivityAdapter {
  readonly id: ProductivityId;
  readonly transport: ProviderTransport;
  readonly scopes: readonly string[];
  authorizationUrl(state: string, challenge: string): string;
  exchange(code: string, verifier: string, signal: AbortSignal): Promise<ProductivitySecret>;
  refresh(secret: ProductivitySecret, signal: AbortSignal): Promise<ProductivitySecret>;
  revoke(secret: ProductivitySecret, signal: AbortSignal): Promise<void>;
  discover(
    secret: ProductivitySecret,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ResourcePage>;
  target(secret: ProductivitySecret, id: string, signal: AbortSignal): Promise<Resource>;
  create(
    secret: ProductivitySecret,
    payload: Record<string, Json>,
    signal: AbortSignal,
  ): Promise<{ resourceId: string; url: string | null }>;
}
export interface OAuthConfiguration {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}
