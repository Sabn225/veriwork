// An error the browser is allowed to see: a code the forms translate, an HTTP status, and optionally the fields at fault.
// `detail` is for the server log only.
export class ApiError extends Error {
  constructor(code, status = 400, detail = '', fields = undefined) {
    super(detail || code);
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
}
