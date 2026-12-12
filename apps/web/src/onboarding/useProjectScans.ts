import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useContext } from "react";

import { agentSessionScan } from "../state/agentSessions";
import { environmentAtomList, environmentIdsKey } from "../state/environmentAtomList";
import { formatEnvironmentQueryError } from "../state/query";

const scanAtom = (environmentId: EnvironmentId) => agentSessionScan({ environmentId, input: {} });
const scanWithT3Atom = (environmentId: EnvironmentId) =>
  agentSessionScan({ environmentId, input: { includeT3Code: true } });
const projectScansAtom = environmentAtomList("web-project-scans", scanAtom);
const projectScansWithT3Atom = environmentAtomList("web-project-scans-t3", scanWithT3Atom);

export function useProjectScans(
  environmentIds: readonly EnvironmentId[],
  options?: { readonly includeT3Code?: boolean },
) {
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const includeT3Code = options?.includeT3Code === true;
  const results = useAtomValue(
    (includeT3Code ? projectScansWithT3Atom : projectScansAtom)(environmentIdsKey(environmentIds)),
  );
  return environmentIds.map((environmentId, index) => {
    const result = results[index]!;
    return {
      environmentId,
      data: AsyncResult.getOrElse(result, () => null),
      error: result._tag === "Failure" ? formatEnvironmentQueryError(result.cause, resolve) : null,
      isPending: result.waiting || result._tag === "Initial",
      refresh: () => registry.refresh((includeT3Code ? scanWithT3Atom : scanAtom)(environmentId)),
    };
  });
}
