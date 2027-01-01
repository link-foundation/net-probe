/**
 * Adds two numbers
 * @param a - First number
 * @param b - Second number
 * @returns Sum of a and b
 */
export declare const add: (a: number, b: number) => number;

/**
 * Multiplies two numbers
 * @param a - First number
 * @param b - Second number
 * @returns Product of a and b
 */
export declare const multiply: (a: number, b: number) => number;

/**
 * Delays execution for specified milliseconds
 * @param ms - Milliseconds to wait
 * @returns Promise that resolves after the delay
 */
export declare const delay: (ms: number) => Promise<void>;

export interface Evidence {
  ip: string;
  country?: string;
  region?: string;
  city?: string;
  asn?: string;
  organization?: string;
  latitude?: number;
  longitude?: number;
}
export interface Provider {
  name: string;
  enabled?: boolean;
  discover?: boolean;
  lookup?: boolean;
  offline?: boolean;
  timeout?: number;
  query(context: {
    ip: string | null;
    signal: AbortSignal;
  }): Evidence | Promise<Evidence>;
}
export type Observation = { service: string } & (
  | { data: Evidence }
  | { error: string }
);
type Choice<T> = { value: T; services: string[] };
type Attributes = Omit<Evidence, 'ip'>;
export type Geo = {
  ip: string | null;
  disagreements: {
    [K in keyof Attributes]?: Choice<NonNullable<Attributes[K]>>[];
  };
} & { [K in keyof Required<Attributes>]: Required<Attributes>[K] | null };
export interface Route {
  gateway: string | null;
  interface: string | null;
  metric: number;
}
export interface Hop {
  ttl: number;
  rttMs: (number | null)[];
  sent: number | null;
  received: number | null;
  lastMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  averageMs: number | null;
  jitterMs: number | null;
  lossPercent: number;
  responders: (Geo & { observations: Observation[] })[];
}
export interface Report {
  schemaVersion: 1;
  local: {
    interfaces: {
      name: string;
      address: string;
      cidr: string | null;
      scope: string;
      internal: boolean;
    }[];
    dns: string[];
    routes: Route[];
    defaultRoute: Route | null;
    gateway: string | null;
  };
  external: {
    ip: string | null;
    primary: string | null;
    confirmedBy: string[];
    disagreements: Choice<string>[];
  };
  geo: Geo;
  observations: Observation[];
  trace: {
    target: string;
    targetResponded: boolean | null;
    error: string | null;
    hops: Hop[];
  } | null;
}
type Field = Exclude<keyof Report, 'schemaVersion'>;
export interface Options {
  fields?: Field[];
  services?: string[];
  extraProviders?: Provider[];
  ip?: string;
  mmdb?: string[];
  target?: string;
  trace?: boolean;
  timeout?: number;
  offline?: boolean;
  verbose?: boolean;
  log?: (message: string) => void;
}
type Projection = Pick<Report, 'schemaVersion'> & Partial<Report>;
export declare function gather(
  options?: Omit<Options, 'fields'> & { fields?: undefined }
): Promise<Report>;
export declare function gather(options: Options): Promise<Projection>;
export declare const probe: typeof gather;
export declare function toLino(report: Projection): Promise<string>;

export interface MonitorOptions {
  direct: string;
  vpn: string;
  logFile?: string;
  interval?: number;
  count?: number;
  target?: string;
  timeout?: number;
  signal?: AbortSignal;
  verbose?: boolean;
  log?: (message: string) => void;
}
export interface PathMeasurement {
  interface: string;
  index: number | null;
  stage: 'interface' | 'connect' | 'tls' | 'ok';
  connectMs: number | null;
  tlsMs: number | null;
  error: string | null;
  attempts: number;
  failures: number;
}
export type PathStatus =
  | 'both-up'
  | 'direct-only-failure'
  | 'vpn-only-failure'
  | 'both-failed'
  | 'inconclusive';
export interface Measurement {
  schemaVersion: 1;
  sequence: number;
  timestamp: string;
  target: string;
  timeoutMs: number;
  direct: PathMeasurement;
  vpn: PathMeasurement;
  status: PathStatus;
  previousStatus: PathStatus | null;
}
export declare function monitor(
  options: MonitorOptions
): AsyncGenerator<Measurement, void>;
