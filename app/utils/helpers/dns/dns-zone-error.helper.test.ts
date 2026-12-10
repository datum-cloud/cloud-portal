import {
  getDnsZoneErrorGuidance,
  getDnsZoneErrorState,
  isDnsZoneErrored,
  isDnsZoneInUse,
} from './dns-zone-error.helper';
import type { DnsZone } from '@/resources/dns-zones';
import { describe, expect, test } from 'vitest';

type Condition = { type: string; status: string; reason?: string; message?: string };

function zone(conditions: Condition[]): DnsZone {
  return {
    name: 'shop-example-com',
    domainName: 'shop.example.com',
    status: { conditions },
  } as unknown as DnsZone;
}

function refused(message: string): DnsZone {
  return zone([
    { type: 'Accepted', status: 'False', reason: 'DNSZoneInUse', message },
    { type: 'Programmed', status: 'False', reason: 'DNSZoneInUse', message },
  ]);
}

describe('isDnsZoneInUse', () => {
  test('is true when the zone is refused with DNSZoneInUse', () => {
    expect(isDnsZoneInUse(refused('shop.example.com is claimed by another project.'))).toBe(true);
  });

  test('is false for other Accepted=False reasons', () => {
    expect(
      isDnsZoneInUse(
        zone([{ type: 'Accepted', status: 'False', reason: 'PendingDomainVerification' }])
      )
    ).toBe(false);
    expect(isDnsZoneInUse(zone([{ type: 'Accepted', status: 'False', reason: 'Pending' }]))).toBe(
      false
    );
  });

  test('is false for an accepted zone or a missing zone', () => {
    expect(
      isDnsZoneInUse(zone([{ type: 'Accepted', status: 'True', reason: 'DNSZoneInUse' }]))
    ).toBe(false);
    expect(isDnsZoneInUse(undefined)).toBe(false);
  });
});

describe('isDnsZoneErrored', () => {
  test('treats a refused zone as errored', () => {
    const state = getDnsZoneErrorState(refused('example.com is claimed by another project.'));
    expect(state).toMatchObject({ hasError: true, reason: 'DNSZoneInUse' });
  });

  test('does not treat a zone waiting on domain verification as errored', () => {
    const waiting = zone([
      { type: 'Accepted', status: 'False', reason: 'PendingDomainVerification' },
      { type: 'Programmed', status: 'False', reason: 'PendingDomainVerification' },
    ]);
    expect(getDnsZoneErrorState(waiting).hasError).toBe(false);
    expect(
      isDnsZoneErrored({
        status: 'pending',
        message: '',
        isProgrammed: false,
        programmedReason: 'PendingDomainVerification',
      } as never)
    ).toBe(false);
  });
});

describe('getDnsZoneErrorGuidance', () => {
  test('quotes the server message that names the conflicting name', () => {
    const message = 'example.com, a parent of shop.example.com, is claimed by another project.';
    const guidance = getDnsZoneErrorGuidance('DNSZoneInUse', message);
    expect(guidance.title).toBe('This domain is already in use');
    expect(guidance.description.startsWith(message)).toBe(true);
    expect(guidance.description).toContain('retries automatically');
    expect(guidance.description).toContain('24 hours');
    expect(guidance.description).toContain('another of your projects');
    expect(guidance.description).toContain('contact support');
  });

  test('matches on the reason alone, whatever the message says', () => {
    const guidance = getDnsZoneErrorGuidance('DNSZoneInUse', 'a.shop.example.com is taken');
    expect(guidance.title).toBe('This domain is already in use');
    expect(guidance.description.startsWith('a.shop.example.com is taken. ')).toBe(true);
  });

  test('falls back to the message when the reason is missing', () => {
    const guidance = getDnsZoneErrorGuidance(undefined, 'DNSZone claimed by another resource');
    expect(guidance.title).toBe('This domain is already in use');
    expect(guidance.description.startsWith('DNSZone claimed by another resource. ')).toBe(true);
  });

  test('still gives guidance when there is no message', () => {
    const guidance = getDnsZoneErrorGuidance('DNSZoneInUse');
    expect(guidance.description.startsWith('This zone retries automatically')).toBe(true);
  });

  test('leaves other reasons to their own rules', () => {
    expect(getDnsZoneErrorGuidance('ProgrammingFailed', 'quota exceeded').title).toBe(
      'DNS zone limit reached'
    );
  });
});
