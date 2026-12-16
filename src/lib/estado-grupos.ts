// Un único criterio para Organización de grupos y Gestionar partidos.
export function groupStatus(groups: { estado: string }[]) {
  if (!groups.length) return "sin_propuesta" as const;
  if (groups.every(group => group.estado === "confirmado")) return "confirmado" as const;
  if (groups.every(group => group.estado === "borrador")) return "borrador" as const;
  return "mixto" as const;
}
