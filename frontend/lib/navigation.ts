export function getLoginPath(): string {
  return "/user/token";
}

export function getScanLoginPath(): string {
  return "/user/scan";
}

export function redirectToLogin(router: { push: (url: string) => void }): void {
  router.push(getLoginPath());
}
