import { showMutationErrorToast } from '@/components/error/mutation-error-toast';
import {
  OriginTypeCards,
  WorkloadServiceFields,
  type OriginType,
} from '@/features/edge/proxy/form/origin-type-fields';
import { ProtocolEndpointInput } from '@/features/edge/proxy/form/protocol-endpoint-input';
import { ProxyTlsField } from '@/features/edge/proxy/form/tls-field';
import { useComputePluginSlug } from '@/features/edge/proxy/overview/compute-backend';
import { AnalyticsAction, useAnalytics } from '@/modules/rybbit';
import {
  type HttpProxySchema,
  httpProxySchema,
  useCreateHttpProxy,
} from '@/resources/http-proxies';
import { paths } from '@/utils/config/paths.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { generateRandomString, tryGenerateId } from '@/utils/helpers/text.helper';
import { Form } from '@datum-cloud/datum-ui/form';
import { toast } from '@datum-cloud/datum-ui/toast';
import { forwardRef, useCallback, useImperativeHandle, useState } from 'react';
import { useNavigate } from 'react-router';

export interface HttpProxyFormDialogRef {
  /** `workload` opens it on Datum compute with that workload chosen, when it has a service. */
  show: (options?: { workload?: string }) => void;
  hide: () => void;
}

interface HttpProxyFormDialogProps {
  projectId: string;
  onError?: (error: Error) => void;
  /**
   * Called with the new load balancer instead of opening it, for pages where
   * leaving would lose the person's place (the project home page). Without
   * it the dialog navigates to the new load balancer, as on the ALB pages.
   */
  onCreated?: (proxy: { name: string; chosenName?: string }) => void;
}

export const HttpProxyFormDialog = forwardRef<HttpProxyFormDialogRef, HttpProxyFormDialogProps>(
  ({ projectId, onError, onCreated }, ref) => {
    const [open, setOpen] = useState(false);
    const [nameRandomSuffix] = useState(() => generateRandomString(6));
    const [isIPOrigin, setIsIPOrigin] = useState(false);
    const [protocol, setProtocol] = useState('https');
    const [originType, setOriginType] = useState<OriginType>('endpoint');
    // The workload a link asked for (the compute plugin's "Add to a load balancer").
    const [preferredWorkload, setPreferredWorkload] = useState<string>();
    // Only projects entitled to compute have the plugin, and workloads to pick.
    const computeAvailable = !!useComputePluginSlug(projectId);
    const toWorkload = computeAvailable && originType === 'networkService';

    const navigate = useNavigate();
    const { trackAction } = useAnalytics();

    const createProxyMutation = useCreateHttpProxy(projectId, {
      onError: (error) => {
        showMutationErrorToast(error, {
          fallbackTitle: 'Application Load Balancer',
          scope: 'project',
          projectId,
        });
        onError?.(error);
      },
    });

    const defaultValues: Partial<HttpProxySchema> = {
      originType: preferredWorkload && computeAvailable ? 'networkService' : 'endpoint',
      ...(preferredWorkload ? { chosenName: preferredWorkload } : {}),
      protocol: 'https',
      trafficProtectionMode: 'Enforce',
      paranoiaLevelBlocking: 1,
      enableHttpRedirect: true,
    };

    const show = useCallback((options?: { workload?: string }) => {
      setPreferredWorkload(options?.workload);
      setOriginType(options?.workload ? 'networkService' : 'endpoint');
      setOpen(true);
    }, []);

    const hide = useCallback(() => {
      setOpen(false);
    }, []);

    useImperativeHandle(ref, () => ({ show, hide }), [show, hide]);

    const handleSubmit = async (data: HttpProxySchema) => {
      const protocol = data.protocol || 'https';
      const origin =
        data.originType === 'networkService' && data.serviceName && data.servicePort
          ? { networkService: { name: data.serviceName, port: data.servicePort } }
          : { endpoint: `${protocol}://${data.endpointHost}`, tlsHostname: data.tlsHostname };

      const resourceName = data.chosenName
        ? tryGenerateId(data.chosenName, {
            randomText: nameRandomSuffix,
            randomLength: 6,
          })
        : data.name;
      if (!resourceName) {
        toast.error('Application Load Balancer', {
          description: 'Use a display name with at least one letter or number.',
        });
        return;
      }

      const createdProxy = await createProxyMutation.mutateAsync({
        name: resourceName,
        chosenName: data.chosenName,
        ...origin,
        hostnames: data.hostnames,
        trafficProtectionMode: 'Enforce',
        paranoiaLevels: { blocking: 1 },
        enableHttpRedirect: true,
      });

      trackAction(AnalyticsAction.AddProxy);
      if (onCreated) {
        setOpen(false);
        onCreated(createdProxy);
        return;
      }
      void navigate(
        getPathWithParams(paths.project.detail.proxy.detail.root, {
          projectId,
          proxyId: createdProxy.name,
        })
      );
    };

    return (
      <Form.Dialog
        open={open}
        onOpenChange={setOpen}
        title="Add an Application Load Balancer"
        description="Put your apps, API's, and agents behind a secure, global proxy."
        schema={httpProxySchema}
        defaultValues={defaultValues}
        onSubmit={handleSubmit}
        loading={createProxyMutation.isPending}
        submitText="Create"
        submitTextLoading="Creating..."
        className="w-full focus:ring-0 focus:outline-none sm:max-w-2xl">
        <div className="divide-border space-y-0 divide-y *:px-5 *:py-5 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
          <Form.Field name="chosenName" required>
            {({ field, meta }) => {
              const resourceName = field.value
                ? (tryGenerateId(field.value as string, {
                    randomText: nameRandomSuffix,
                    randomLength: 6,
                  }) ?? '')
                : '';

              return (
                <div className="relative space-y-2">
                  <div className="flex w-full items-center justify-between gap-2">
                    <label htmlFor={field.id} className="text-foreground/80 text-xs font-semibold">
                      Display name {meta.required && <span className="text-destructive/80">*</span>}
                    </label>
                  </div>
                  <Form.Input
                    autoFocus
                    placeholder="e.g. Customer API"
                    className="-mb-0.5"
                    data-e2e="create-alb-name-input"
                  />
                  <input type="hidden" name="name" value={resourceName} />
                </div>
              );
            }}
          </Form.Field>

          <div className="flex flex-col gap-5">
            {computeAvailable ? (
              <Form.Field name="originType" label="Origin type">
                {({ control }) => (
                  <OriginTypeCards
                    value={originType}
                    onChange={(next) => {
                      control.change(next);
                      setOriginType(next);
                    }}
                  />
                )}
              </Form.Field>
            ) : null}

            {toWorkload ? (
              <WorkloadServiceFields projectId={projectId} preferredWorkload={preferredWorkload} />
            ) : (
              <Form.Field
                tooltip="Origin is the hostname or IP address where your service is running"
                name="endpointHost"
                label="Origin"
                required>
                <ProtocolEndpointInput onIPChange={setIsIPOrigin} onProtocolChange={setProtocol} />
              </Form.Field>
            )}
          </div>

          {!toWorkload && isIPOrigin && <ProxyTlsField required={protocol === 'https'} />}
        </div>
      </Form.Dialog>
    );
  }
);

HttpProxyFormDialog.displayName = 'HttpProxyFormDialog';
