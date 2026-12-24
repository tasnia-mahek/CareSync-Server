const transitions = {
  approve: { pending: "approved", rejected: "approved" },
  reject: { pending: "rejected" },
  suspend: { approved: "suspended" },
  reactivate: { suspended: "approved" },
};

export function getDoctorStatusTransition(status, action) {
  return transitions[action]?.[status] ?? null;
}
