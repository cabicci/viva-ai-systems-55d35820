const deny = () => {
  throw Error("Isolated preview");
};
export {
  deny as freeAccessCommand,
  deny as packageEditorCommand,
  deny as Link,
  deny as useServerFn,
  deny as useLocaleLinkSearch,
};
