import {
  createRemoteJWKSet,
  errors,
  jwtVerify,
} from "jose";

const validRoles = new Set(["patient", "operator", "admin"]);
const invalidTokenErrors = [
  errors.JOSEAlgNotAllowed,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWTClaimValidationFailed,
  errors.JWTExpired,
  errors.JWTInvalid,
  errors.JWKSNoMatchingKey,
];

let remoteJwks;

function getJwks() {
  const jwksUrl = process.env.BETTER_AUTH_JWKS_URL;

  if (!jwksUrl) {
    throw new Error("BETTER_AUTH_JWKS_URL is required to verify access tokens.");
  }

  if (!remoteJwks) {
    remoteJwks = createRemoteJWKSet(new URL(jwksUrl));
  }

  return remoteJwks;
}

function isInvalidTokenError(error) {
  return invalidTokenErrors.some((ErrorType) => error instanceof ErrorType);
}

export async function verifyToken(request, response, next) {
  const authorization = request.get("authorization");
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);

  if (!match) {
    return response.status(401).json({ error: "Bearer token required." });
  }

  const issuer = process.env.BETTER_AUTH_ISSUER;
  const audience = process.env.BETTER_AUTH_AUDIENCE;

  if (!issuer || !audience) {
    return next(
      new Error("BETTER_AUTH_ISSUER and BETTER_AUTH_AUDIENCE are required."),
    );
  }

  try {
    const { payload } = await jwtVerify(match[1], getJwks(), {
      issuer,
      audience,
    });

    if (
      typeof payload.sub !== "string" ||
      typeof payload.role !== "string" ||
      !validRoles.has(payload.role)
    ) {
      return response.status(401).json({ error: "Invalid bearer token." });
    }

    request.auth = {
      userId: payload.sub,
      role: payload.role,
      email: typeof payload.email === "string" ? payload.email : undefined,
      name: typeof payload.name === "string" ? payload.name : undefined,
      doctorId:
        typeof payload.doctorId === "string" ? payload.doctorId : undefined,
      doctorName:
        typeof payload.doctorName === "string"
          ? payload.doctorName
          : undefined,
      clinic: typeof payload.clinic === "string" ? payload.clinic : undefined,
    };

    return next();
  } catch (error) {
    if (isInvalidTokenError(error)) {
      return response.status(401).json({ error: "Invalid or expired token." });
    }

    return next(error);
  }
}

export function requireRole(...roles) {
  if (!roles.length || roles.some((role) => !validRoles.has(role))) {
    throw new Error("requireRole needs one or more valid CareSync roles.");
  }

  return function roleGuard(request, response, next) {
    if (!request.auth) {
      return response.status(401).json({ error: "Authentication required." });
    }

    if (!roles.includes(request.auth.role)) {
      return response.status(403).json({ error: "Insufficient role." });
    }

    return next();
  };
}
