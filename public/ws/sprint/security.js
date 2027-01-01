// When a change is worth a security review, by the names of its files alone. Pure, so node tests it.

const PARTS = [
  ['authentication', /^(auth\w*|oauth\w*|oidc|saml|sso|login|logins|logout|signin|signup|password|passwords|passwd|session|sessions|token|tokens|jwt|cookie|cookies|mfa|otp)$/],
  ['permissions', /^(permission|permissions|role|roles|acl|rbac|privilege|privileges|access|cors|csrf|guard|guards)$/],
  ['secrets and encryption', /^(secret|secrets|credential|credentials|crypto|cipher|encrypt\w*|decrypt\w*|encryption|keystore|vault|certificate|certificates)$/],
  ['uploads', /^(upload|uploads|uploader|multipart|attachment|attachments)$/],
];
const NOT_AUTH = /^author(s|ed|ing|ship)?$/;
const DEPENDENCIES = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|pom\.xml|build\.gradle(\.kts)?|libs\.versions\.toml|requirements[\w.-]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|go\.(mod|sum)|Cargo\.(toml|lock)|Gemfile(\.lock)?|composer\.(json|lock)|[^/]+\.csproj|Directory\.Packages\.props)$/i;
const TEST = /(^|\/)(tests?|__tests__|spec|fixtures)\/|[._-](test|spec)\.\w+$|Tests?\.\w+$/;
const words = path => path.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(w => !NOT_AUTH.test(w));

/** What the changed files are about that is worth a security review: ['authentication', 'dependencies']; [] when their names say nothing. */
export function touched(paths) {
  const files = paths.filter(p => !TEST.test(p)), all = files.flatMap(words);
  return [...PARTS.flatMap(([name, is]) => (all.some(w => is.test(w)) ? [name] : [])), ...files.some(p => DEPENDENCIES.test(p)) ? ['dependencies'] : []];
}
