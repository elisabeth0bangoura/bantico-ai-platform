interface Window {
  bantico?: {
    track: (eventType: string, props?: Record<string, unknown>) => void;
    identify: (traits?: Record<string, unknown>) => void;
    pageview: () => void;
    debug: () => unknown;
  };
}