export {
	type ConditionalM365Write,
	legacyM365CredentialPath,
	m365CredentialFolder,
	m365CredentialPath,
	type StoredM365Credential,
} from './credential.js'
export {
	clearStoredM365Credential,
	readStoredM365Credential,
	replaceStoredM365Credential,
	writeStoredM365Credential,
} from '../../credentials/index.js'
export {
	M365_CANCELLED_TEXT,
	M365_EXPIRED_TEXT,
	M365_NO_LICENCE_TEXT,
	M365_PERSONAL_ACCOUNT_TEXT,
	plainRefusal,
} from './errors.js'
export {
	M365_CLIENT_ID,
	M365_ENDPOINTS,
	M365_HUB_ORIGIN,
	M365_TEST_ENDPOINTS_ENV,
	m365HubOrigin,
	testEndpointsFromEnv,
	M365_REDIRECT_URI,
	type M365Endpoints,
	m365Endpoints,
} from './identity.js'
export {
	beginM365Login,
	completePendingM365Login,
	type M365Login,
	type M365LoginOptions,
	type M365LoginOutcome,
} from './login.js'
export { M365SignInError } from './oauth.js'
export { isNativeclientAddress, parseNativeclientAddress } from './redirect.js'
export {
	ensureFreshM365Credential,
	type EnsureFreshOptions,
	M365_REFRESH_WINDOW_MS,
	m365CredentialIsDue,
} from './refresh.js'
