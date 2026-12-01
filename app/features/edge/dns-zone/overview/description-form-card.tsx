import { showMutationErrorToast } from '@/components/error/mutation-error-toast';
import { ReadOnlyGuard } from '@/features/project/read-only';
import { PermissionGate } from '@/modules/rbac';
import type { DnsZone } from '@/resources/dns-zones';
import { createDnsZoneSchema, useUpdateDnsZone } from '@/resources/dns-zones';
import { Button } from '@datum-cloud/datum-ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
} from '@datum-cloud/datum-ui/card';
import { Form } from '@datum-cloud/datum-ui/form';
import { toast } from '@datum-cloud/datum-ui/toast';

export const DescriptionFormCard = ({
  projectId,
  defaultValue,
}: {
  projectId: string;
  defaultValue: DnsZone;
}) => {
  const updateDnsZoneMutation = useUpdateDnsZone(projectId, defaultValue?.name ?? '', {
    onSuccess: () => {
      toast.success('DNS Zone', {
        description: 'You have successfully updated the DNS Zone description.',
      });
    },
    onError: (error: Error) => {
      showMutationErrorToast(error, { fallbackTitle: 'Error', scope: 'project', projectId });
    },
  });

  return (
    <Card size="sm" sectioned>
      <CardHeader size="sm" bordered>
        <CardDescription className="text-xs">
          This description is for your own reference and won&apos;t be shared externally
        </CardDescription>
      </CardHeader>
      <Form.Root
        id="description-form"
        schema={createDnsZoneSchema}
        mode="onBlur"
        defaultValues={{
          domainName: defaultValue?.domainName ?? '',
          description: defaultValue?.description ?? '',
        }}
        isSubmitting={updateDnsZoneMutation.isPending}
        onSubmit={(data) => {
          updateDnsZoneMutation.mutate({
            description: data.description ?? '',
            resourceVersion: defaultValue.resourceVersion,
          });
        }}
        className="flex flex-col space-y-0">
        {({ form, isSubmitting }) => (
          <>
            <CardContent className="space-y-6">
              <Form.Field name="domainName" className="hidden">
                <Form.Input type="text" placeholder="e.g. example.com" />
              </Form.Field>

              <Form.Field name="description">
                <Form.Input type="text" placeholder="e.g. Our main marketing site" autoFocus />
              </Form.Field>
            </CardContent>
            <CardFooter bordered className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                htmlType="button"
                type="quaternary"
                theme="outline"
                disabled={isSubmitting}
                size="xs"
                className="w-full sm:w-auto"
                onClick={() => {
                  form.reset();
                }}>
                Cancel
              </Button>
              {/* PermissionGate outside, ReadOnlyGuard inside: PermissionGate
                  drops any `disabled` cloned onto it, so the read-only guard has
                  to sit adjacent to the leaf to genuinely disable Save. Both
                  gates forward `disabled` down, so either denial reaches
                  Form.Submit; when both apply the inner read-only tooltip is the
                  innermost hover target and still wins. */}
              <PermissionGate
                resource="dnszones"
                verb="patch"
                group="dns.networking.miloapis.com"
                scope="project"
                mode="disable"
                deniedReason="You don't have permission to edit this DNS zone">
                <ReadOnlyGuard>
                  <Form.Submit size="xs" className="w-full sm:w-auto" loadingText="Saving">
                    Save
                  </Form.Submit>
                </ReadOnlyGuard>
              </PermissionGate>
            </CardFooter>
          </>
        )}
      </Form.Root>
    </Card>
  );
};
