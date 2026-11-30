// Test stub for MSAL (OneDrive pull): never signed in.
window.msal = { PublicClientApplication: class { async initialize() {} async handleRedirectPromise() { return null; } getAllAccounts() { return []; } } };
