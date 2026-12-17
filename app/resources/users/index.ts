export * from './user.schema';
export * from './user.adapter';
export * from './user.service';
export * from './user.queries';

// GraphQL service + hooks (sessions). Named exports to avoid the userKeys
// name collision with user.service.
export { createUserGqlService, type UserGqlService } from './user.gql-service';
export {
  useUserActiveSessionsGql,
  useRevokeUserActiveSessionGql,
  useSignOutOtherSessionsGql,
  useHydrateUserActiveSessionsGql,
} from './user.gql-queries';
export {
  describeSession,
  otherSessionsSignOutCounts,
  sessionExpiryStatus,
  type OtherSessionsSignOutCounts,
  type SessionExpiryStatus,
} from './user.sessions';
