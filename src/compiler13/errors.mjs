// PawForth error types and the standard THROW code table.
export const THROW_CODES = Object.freeze({
  ABORT: -1,
  ABORT_MESSAGE: -2,
  STACK_OVERFLOW: -3,
  STACK_UNDERFLOW: -4,
  RETURN_STACK_OVERFLOW: -5,
  RETURN_STACK_UNDERFLOW: -6,
  DO_LOOPS_TOO_DEEP: -7,
  DICTIONARY_OVERFLOW: -8,
  INVALID_MEMORY_ADDRESS: -9,
  DIVISION_BY_ZERO: -10,
  RESULT_OUT_OF_RANGE: -11,
  ARGUMENT_TYPE_MISMATCH: -12,
  UNDEFINED_WORD: -13,
  INTERPRETING_COMPILE_ONLY: -14,
  INVALID_FORGET: -15,
  ATTEMPT_TO_USE_ZERO_LENGTH_STRING: -16,
  PICTURED_NUMERIC_OUTPUT_STRING_OVERFLOW: -17,
  PARSED_STRING_OVERFLOW: -18,
  DEFINITION_NAME_TOO_LONG: -19,
  WRITE_TO_READ_ONLY_LOCATION: -20,
  UNSUPPORTED_OPERATION: -21,
  CONTROL_STRUCTURE_MISMATCH: -22,
  ADDRESS_ALIGNMENT_EXCEPTION: -23,
  INVALID_NUMERIC_ARGUMENT: -24,
  RETURN_STACK_IMBALANCE: -25,
  LOOP_PARAMETERS_UNAVAILABLE: -26,
  INVALID_RECURSION: -27,
  USER_INTERRUPT: -28,
  COMPILER_NESTING: -29,
  OBSOLESCENT_FEATURE: -30,
  BODY_NOT_DEFINED: -31,
  INVALID_NAME_ARGUMENT: -32,
  BLOCK_READ_EXCEPTION: -33,
  BLOCK_WRITE_EXCEPTION: -34,
  INVALID_BLOCK_NUMBER: -35,
  INVALID_FILE_POSITION: -36,
  FILE_IO_EXCEPTION: -37,
  NON_EXISTENT_FILE: -38,
  UNEXPECTED_END_OF_FILE: -39,
  INVALID_BASE: -40,
  LOSS_OF_PRECISION: -41,
  FLOATING_POINT_DIVIDE_BY_ZERO: -42,
  FLOATING_POINT_RESULT_OUT_OF_RANGE: -43,
  FLOATING_POINT_STACK_OVERFLOW: -44,
  FLOATING_POINT_STACK_UNDERFLOW: -45,
  FLOATING_POINT_INVALID_ARGUMENT: -46,
  COMPILATION_WORD_LIST_DELETED: -47,
  INVALID_POSTPONE: -48,
  SEARCH_ORDER_OVERFLOW: -49,
  SEARCH_ORDER_UNDERFLOW: -50,
  COMPILATION_WORD_LIST_CHANGED: -51,
  CONTROL_FLOW_STACK_OVERFLOW: -52,
  EXCEPTION_STACK_OVERFLOW: -53,
  FLOATING_POINT_UNDERFLOW: -54,
  FLOATING_POINT_UNIDENTIFIED_FAULT: -55,
  QUIT: -56,
  EXCEPTION_IN_SENDING_OR_RECEIVING: -57,
  BRACKET_IF_ELSE_THEN_EXCEPTION: -58,
  ALLOCATE_EXCEPTION: -59,
  FREE_EXCEPTION: -60,
  RESIZE_EXCEPTION: -61,
  CLOSE_FILE_EXCEPTION: -62,
  CREATE_FILE_EXCEPTION: -63,
  DELETE_FILE_EXCEPTION: -64,
  FILE_POSITION_EXCEPTION: -65,
  FILE_SIZE_EXCEPTION: -66,
  FILE_STATUS_EXCEPTION: -67,
  FLUSH_FILE_EXCEPTION: -68,
  OPEN_FILE_EXCEPTION: -69,
  READ_FILE_EXCEPTION: -70,
  READ_LINE_EXCEPTION: -71,
  RENAME_FILE_EXCEPTION: -72,
  REPOSITION_FILE_EXCEPTION: -73,
  RESIZE_FILE_EXCEPTION: -74,
  WRITE_FILE_EXCEPTION: -75,
  WRITE_LINE_EXCEPTION: -76,
  MALFORMED_XCHAR: -77,
  SUBSTITUTE_EXCEPTION: -78,
  REPLACES_EXCEPTION: -79,
});

export const THROW_MESSAGES = Object.freeze({
  "-1": "ABORT",
  "-2": "ABORT\"",
  "-3": "stack overflow",
  "-4": "stack underflow",
  "-5": "return stack overflow",
  "-6": "return stack underflow",
  "-7": "do-loops nested too deeply during execution",
  "-8": "dictionary overflow",
  "-9": "invalid memory address",
  "-10": "division by zero",
  "-11": "result out of range",
  "-12": "argument type mismatch",
  "-13": "undefined word",
  "-14": "interpreting a compile-only word",
  "-15": "invalid FORGET",
  "-16": "attempt to use zero-length string as a name",
  "-17": "pictured numeric output string overflow",
  "-18": "parsed string overflow",
  "-19": "definition name too long",
  "-20": "write to a read-only location",
  "-21": "unsupported operation",
  "-22": "control structure mismatch",
  "-23": "address alignment exception",
  "-24": "invalid numeric argument",
  "-25": "return stack imbalance",
  "-26": "loop parameters unavailable",
  "-27": "invalid recursion",
  "-28": "user interrupt",
  "-29": "compiler nesting",
  "-30": "obsolescent feature",
  "-31": ">BODY used on non-CREATEd definition",
  "-32": "invalid name argument (e.g. TO xxx)",
  "-36": "invalid file position",
  "-37": "file I/O exception",
  "-38": "non-existent file",
  "-39": "unexpected end of file",
  "-40": "invalid BASE for floating point conversion",
  "-42": "floating-point divide by zero",
  "-43": "floating-point result out of range",
  "-44": "floating-point stack overflow",
  "-45": "floating-point stack underflow",
  "-46": "floating-point invalid argument",
  "-48": "invalid POSTPONE",
  "-52": "control-flow stack overflow",
  "-56": "QUIT",
  "-58": "[IF], [ELSE], or [THEN] exception",
  "-59": "ALLOCATE exception",
  "-60": "FREE exception",
  "-61": "RESIZE exception",
  "-62": "CLOSE-FILE exception",
  "-63": "CREATE-FILE exception",
  "-64": "DELETE-FILE exception",
  "-65": "FILE-POSITION exception",
  "-66": "FILE-SIZE exception",
  "-68": "FLUSH-FILE exception",
  "-69": "OPEN-FILE exception",
  "-70": "READ-FILE exception",
  "-71": "READ-LINE exception",
  "-72": "RENAME-FILE exception",
  "-73": "REPOSITION-FILE exception",
  "-74": "RESIZE-FILE exception",
  "-75": "WRITE-FILE exception",
  "-76": "WRITE-LINE exception",
});

export class PawForthError extends Error {
  constructor(code, message, details = {}) {
    const fallback = THROW_MESSAGES[String(code)] || `THROW ${code}`;
    super(message || fallback);
    this.name = "PawForthError";
    this.code = code;
    this.throwCode = code;
    this.word = details.word ?? null;
    this.token = details.token ?? null;
    this.source = details.source ?? null;
    this.line = details.line ?? null;
    this.column = details.column ?? null;
    this.details = details;
  }
  get isAbort() {
    return this.code === THROW_CODES.ABORT;
  }
  get isQuit() {
    return this.code === THROW_CODES.QUIT;
  }
  describe() {
    const where = this.line != null ? ` at line ${this.line}, column ${this.column}` : "";
    const word = this.word ? ` in ${this.word}` : "";
    return `${this.message} (THROW ${this.code})${word}${where}`;
  }
  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      word: this.word,
      token: this.token,
      line: this.line,
      column: this.column,
    };
  }
}

export function forthError(code, message, details) {
  return new PawForthError(code, message, details);
}

export function throwCode(code, message, details) {
  if (code === 0) return;
  throw new PawForthError(code, message, details);
}

export function isPawForthError(value) {
  return value instanceof PawForthError;
}

export function messageForCode(code) {
  return THROW_MESSAGES[String(code)] || `user THROW ${code}`;
}

export function wrapHostError(error, code = THROW_CODES.UNSUPPORTED_OPERATION) {
  if (error instanceof PawForthError) return error;
  const wrapped = new PawForthError(code, error?.message || String(error));
  wrapped.cause = error;
  return wrapped;
}
