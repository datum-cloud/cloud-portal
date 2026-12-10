import { useConfirmationDialog } from '@/components/confirmation-dialog/confirmation-dialog.provider';
import { DangerCard } from '@/components/danger-card/danger-card';
import { RestrictedOverlay } from '@/components/restricted-overlay/restricted-overlay';
import { DescriptionFormCard } from '@/features/edge/dns-zone/overview/description-form-card';
import { DnssecCard } from '@/features/edge/dns-zone/overview/dnssec-card';
import { useGuardedRouteData, useResourcePermissions } from '@/modules/rbac';
import { useDeleteDnsZone, type DnsZone } from '@/resources/dns-zones';
import type { Domain } from '@/resources/domains';
import { paths } from '@/utils/config/paths.config';
import { DNS_ZONE_DELETE_RESERVATION_NOTE } from '@/utils/helpers/dns';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { Col, Row } from '@datum-cloud/datum-ui/grid';
import { LoaderOverlay } from '@datum-cloud/datum-ui/loader-overlay';
import { Title } from '@datum-cloud/datum-ui/typography';
import { useNavigate, useParams } from 'react-router';

export const handle = {
  breadcrumb: () => <span>Settings</span>,
};

export default function DnsZoneSettingsPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { data: dnsZone } = useGuardedRouteData<DnsZone, { domain: Domain | null }>(
    'dns-zone-detail'
  );
  const navigate = useNavigate();

  const { canDelete, isLoading: deleteLoading } = useResourcePermissions({
    resource: 'dnszones',
    group: 'dns.networking.miloapis.com',
    scope: 'project',
    verbs: ['delete'],
  });

  const deleteMutation = useDeleteDnsZone(projectId, {
    onSuccess: () => {
      void navigate(
        getPathWithParams(paths.project.detail.dnsZones.root, {
          projectId,
        })
      );
    },
  });

  const { confirm, close: closeConfirmationDialog } = useConfirmationDialog();
  const deleteDnsZone = async () => {
    const displayLabel = dnsZone?.displayName || dnsZone?.domainName || dnsZone?.name;

    await confirm({
      title: 'Delete DNS Zone',
      description: (
        <span>
          Are you sure you want to delete&nbsp;
          <strong>{displayLabel}</strong>? {DNS_ZONE_DELETE_RESERVATION_NOTE}
        </span>
      ),
      submitText: 'Delete zone',
      cancelText: 'Cancel',
      variant: 'destructive',
      showConfirmInput: true,
      onSubmit: async () => {
        closeConfirmationDialog();
        await deleteMutation.mutateAsync(dnsZone?.name ?? '');
      },
    });
  };

  return (
    <div className="flex w-full flex-col gap-8">
      <Row gutter={[0, 24]}>
        <Col span={24}>
          <Title as="h3" level={6} weight="medium" className="mb-4">
            Zone Description
          </Title>
          <DescriptionFormCard projectId={projectId} defaultValue={dnsZone} />
        </Col>

        <Col span={24}>
          <Title as="h3" level={6} weight="medium" className="mb-4">
            DNSSEC
          </Title>
          <DnssecCard />
        </Col>

        <Col span={24}>
          <Title as="h3" level={6} weight="medium" className="mb-4">
            Delete Zone
          </Title>
          <DangerCard
            title="Warning: This Action is Irreversible"
            description={`This action cannot be undone. Once deleted, the ${dnsZone?.domainName} zone and all associated data will be permanently removed. `}
            deleteText="Delete zone"
            loading={deleteMutation.isPending}
            onDelete={deleteDnsZone}
            data-e2e="delete-dns-zone-button"
            actionHidden={deleteLoading || !canDelete}>
            {deleteLoading ? (
              <LoaderOverlay />
            ) : (
              !canDelete && (
                <RestrictedOverlay message="You don't have permission to delete this DNS zone" />
              )
            )}
          </DangerCard>
        </Col>
      </Row>
    </div>
  );
}
