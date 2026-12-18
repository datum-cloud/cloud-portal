export {
  dnsZoneSchema,
  dnsZoneListSchema,
  dnsZoneStatusSchema,
  createDnsZoneSchema,
  updateDnsZoneSchema,
  type DnsZone,
  type DnsZoneList,
  type DnsZoneStatus,
  type CreateDnsZoneInput,
  type UpdateDnsZoneInput,
} from './dns-zone.schema';

export {
  toDnsZone,
  toDnsZoneList,
  toCreateDnsZonePayload,
  toUpdateDnsZonePayload,
} from './dns-zone.adapter';

export {
  createDnsZoneService,
  dnsZoneKeys,
  DNS_ZONE_SYNC_KIND,
  type DnsZoneService,
} from './dns-zone.service';

export {
  dnsZonesListQueryOptions,
  useDnsZones,
  useDnsZone,
  useDnsZonesByDomainRef,
  useCreateDnsZone,
  useUpdateDnsZone,
  useDeleteDnsZone,
} from './dns-zone.queries';

export * from './dns-zone.watch';
