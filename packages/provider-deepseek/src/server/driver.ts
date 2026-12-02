import type { ServerProvider } from "@t3tools/contracts";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import type { ProviderHost } from "@t3tools/provider-core/server/ProviderHost";
import type { ServerProviderDraft } from "@t3tools/provider-core/server/snapshotProbe";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DeepSeekSettings } from "../settings.ts";
import {
  DEEPSEEK_PROVIDER,
  DeepSeekAdapterV2Driver,
  type DeepSeekAdapterV2DriverEnv,
} from "./adapter.ts";
import {
  buildInitialDeepSeekProviderSnapshot,
  checkDeepSeekProviderStatus,
} from "./status.ts";
import { makeDeepSeekTextGeneration } from "./textGeneration.ts";

const decodeDeepSeekSettings = Schema.decodeSync(DeepSeekSettings);

export type DeepSeekDriverEnv = DeepSeekAdapterV2DriverEnv | ProviderHost;

const withInstanceIdentity =
  (input: {
    readonly instanceId: ProviderInstance["instanceId"];
    readonly displayName: string | undefined;
    readonly accentColor: string | undefined;
    readonly continuationGroupKey: string;
  }) =>
  (snapshot: ServerProviderDraft): ServerProvider => ({
    ...snapshot,
    instanceId: input.instanceId,
    driver: DEEPSEEK_PROVIDER,
    ...(input.displayName ? { displayName: input.displayName } : {}),
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    continuation: { groupKey: input.continuationGroupKey },
  });

export const DeepSeekDriver: ProviderDriver<DeepSeekSettings, DeepSeekDriverEnv> = {
  driverKind: DEEPSEEK_PROVIDER,
  metadata: {
    displayName: "DeepSeek / API",
    supportsMultipleInstances: true,
    hasDefaultInstance: true,
  },
  configSchema: DeepSeekSettings,
  defaultConfig: (): DeepSeekSettings => decodeDeepSeekSettings({}),
  create: Effect.fn("DeepSeekDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const processEnv = yield* mergeProviderInstanceEnvironment(environment);
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DEEPSEEK_PROVIDER,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = { ...config, enabled } satisfies DeepSeekSettings;

    const orchestrationAdapter = yield* DeepSeekAdapterV2Driver.create({
      instanceId,
      displayName,
      accentColor,
      environment,
      enabled,
      config,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DEEPSEEK_PROVIDER,
            instanceId,
            detail: "Failed to build DeepSeek orchestration adapter.",
            cause,
          }),
      ),
    );

    const textGeneration = yield* makeDeepSeekTextGeneration(effectiveConfig, processEnv);
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);

    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<DeepSeekSettings>>({
      resolveMaintenance: () =>
        Effect.succeed({
          provider: DEEPSEEK_PROVIDER,
          packageName: null,
          update: null,
          latestVersion: null,
        }),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        buildInitialDeepSeekProviderSnapshot(settings.provider, processEnv).pipe(
          Effect.map(stampIdentity),
        ),
      checkProvider: checkDeepSeekProviderStatus(effectiveConfig, processEnv).pipe(
        Effect.map(stampIdentity),
      ),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DEEPSEEK_PROVIDER,
            instanceId,
            detail: "Failed to build DeepSeek provider snapshot.",
            cause,
          }),
      ),
    );

    return {
      instanceId,
      driverKind: DEEPSEEK_PROVIDER,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter,
      textGeneration,
    } satisfies ProviderInstance;
  }),
};
