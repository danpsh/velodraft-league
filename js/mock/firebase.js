// The mock draft's stand-in for js/firebase.js (mock.html maps it in): a
// player with no account, and "Sign in" goes to the home page.
const MOCK_USER = { uid: 'you', displayName: 'You', email: '' };

export function watchUser(callback) {
  setTimeout(() => callback(MOCK_USER), 0);
  return () => {};
}

export function signIn() {
  location.href = 'index.html';
  return new Promise(() => {});
}

export function signOutUser() {
  return Promise.resolve();
}
