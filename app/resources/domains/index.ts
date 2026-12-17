// Schema exports
export {
  domainResourceSchema,
  domainListSchema,
  createDomainInputSchema,
  updateDomainInputSchema,
  type Domain,
  type DomainList,
  type DomainNameserver,
  type DomainRegistration,
  type IDnsNameserver,
  type IDnsRegistration,
  type CreateDomainInput,
  type UpdateDomainInput,
  // Re-exported validation schemas
  parseDomains,
  domainSchema,
  bulkDomainsSchema,
  type DomainSchema,
  type BulkDomainsSchema,
  // Domain verification status config
  DOMAIN_VERIFICATION_STATUS,
  type DomainStatusConfig,
} from './domain.schema';

// Adapter exports
export {
  toDomain,
  toDomainList,
  toCreateDomainPayload,
  toUpdateDomainPayload,
  toRefreshRegistrationPayload,
  toRefreshVerificationPayload,
} from './domain.adapter';

// Service exports
export {
  createDomainService,
  domainKeys,
  DOMAIN_SYNC_KIND,
  type DomainService,
} from './domain.service';

// Query hook exports
export {
  domainsListQueryOptions,
  useDomains,
  useDomain,
  useCreateDomain,
  useUpdateDomain,
  useDeleteDomain,
  useBulkCreateDomains,
  useRefreshDomainRegistration,
  useRefreshDomainVerification,
} from './domain.queries';

// Watch hook exports
export * from './domain.watch';

// Refresh cooldown exports
export {
  REFRESH_COOLDOWN_SECONDS,
  getRefreshCooldownRemaining,
  formatRefreshCooldown,
  getRefreshCooldownMessage,
  useRefreshCooldown,
} from './refresh-cooldown';

// Nameserver helper exports
export { getDnsHostProviders } from './nameserver.helper';

// Sibling domain lookup exports
export * from './domain.lookup';

// Registration status label exports
export {
  describeRegistrationStatus,
  registrationCheckedAt,
  type RegistrationStatusLabel,
} from './registration-status';
