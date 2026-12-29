/** A value inside a printed command, quoted for a POSIX shell, so that the command runs as it is printed. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}
