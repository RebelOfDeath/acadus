// The test DOM (happy-dom) has no ElementInternals, which the form controls of @vscode-elements need.
// The stand-in keeps the parts the controls call and none of the form behaviour.
if (typeof HTMLElement.prototype.attachInternals !== 'function') {
  HTMLElement.prototype.attachInternals = function attachInternals() {
    return {
      form: null,
      labels: [],
      validity: {},
      validationMessage: '',
      willValidate: true,
      setFormValue() {},
      setValidity() {},
      checkValidity: () => true,
      reportValidity: () => true,
      states: new Set<string>(),
    } as unknown as ElementInternals;
  };
}
