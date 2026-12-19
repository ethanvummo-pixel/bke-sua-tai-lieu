// Nhiều file trong một cửa sổ. File đang xem nằm ngay trong st; các file khác cất ở đây, còn nguyên lịch sử hoàn tác
export class Tabs {
  constructor(st, fields) {
    Object.assign(this, { st, fields, list: [], last: 0 })
    this.blank = Object.fromEntries(fields.map(k => [k, st[k]]))
    st.tab = null
  }

  #at(id) { return this.list.findIndex(t => t.id === id) }
  #of(t) { return t.id === this.st.tab ? this.st : t }
  #put(from) { for (const k of this.fields) this.st[k] = from[k] }
  #keep() { const t = this.list[this.#at(this.st.tab)]; if (t) for (const k of this.fields) t[k] = this.st[k] }

  // Cất file đang xem, thêm một thẻ trống rồi chuyển sang đó
  add() {
    this.#keep()
    this.#put(this.blank)
    this.list.push({ id: ++this.last })
    this.st.tab = this.last
  }
  enter(id) {
    const t = this.list[this.#at(id)]
    if (!t) throw new Error('File này đã đóng')
    if (id === this.st.tab) return
    this.#keep(); this.#put(t); this.st.tab = id
  }
  // Bỏ một thẻ; đang xem thẻ đó thì sang thẻ bên cạnh, hết thẻ thì trống
  remove(id) {
    const i = this.#at(id)
    if (i < 0) return
    this.list.splice(i, 1)
    if (id !== this.st.tab) return
    const next = this.list[i] || this.list[i - 1]
    this.#put(next || this.blank)
    this.st.tab = next?.id ?? null
  }
  find(test) { return this.list.find(t => test(this.#of(t)))?.id ?? null }
  get(id) { const t = this.list[this.#at(id)]; return t && this.#of(t) }
  map(fn) { return this.list.map(t => fn(this.#of(t), t.id)) }
  dirty(id) { const x = this.get(id); return !!(x && (x.editing || x.html?.dirty || x.pdf?.dirty)) }
  get unsaved() { return this.list.map(t => t.id).filter(id => this.dirty(id)) }
}
