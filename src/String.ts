declare global {
  interface String {
    removeMiddle(): string;
  }
}

String.prototype.removeMiddle = function () {
  const firstHalf = this.split(':')[0];
  const secondHalf = this.split('@')[1];
  return `${firstHalf}@${secondHalf}`;
};
