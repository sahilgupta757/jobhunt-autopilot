// The application channel a role came through, from its `source` and `channel` cells. The server's run counts and the
// dashboard's campaigns both use it, so this file imports nothing. A role from any other source belongs to no campaign.
export function laneOf(source: string, channel: string): string | null {
  if (source === 'linkedin-ea' || source === 'linkedin-ex') return source
  if (source === 'linkedin') return channel === 'easy_apply' ? 'linkedin-ea' : 'linkedin-ex'
  return source === 'naukri' || source === 'naukri_search' || source === 'hirist' || source === 'uplers' || source === 'remote_boards' || source === 'country_boards' ? source : null
}
