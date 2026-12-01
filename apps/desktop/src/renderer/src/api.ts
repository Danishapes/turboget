import type { TurboGetAPI } from '../../preload/index';

declare global {
  interface Window {
    turboGetAPI: TurboGetAPI;
  }
}

export const api: TurboGetAPI = window.turboGetAPI;
