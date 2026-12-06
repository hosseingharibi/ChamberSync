import { diffResources, type ProfileDocument, type ProfileResource } from "@/lib/profile";

export function countPendingChanges(
  profiles: Pick<ProfileDocument, "metadata" | "resources">[],
  currentResources: ProfileResource[],
  currentDeviceId: string,
): number {
  return profiles
    .filter((profile) => profile.metadata.sourceDevice.id === currentDeviceId)
    .reduce((count, profile) => count + diffResources(profile.resources, currentResources).length, 0);
}
