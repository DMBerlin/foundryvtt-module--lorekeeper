const BaseTypeDataModel = globalThis.foundry?.abstract?.TypeDataModel ?? class {};

/**
 * TypeDataModel for progressive narrative blocks stored as JournalEntryPage
 * documents of subtype `lorekeeper.block`.
 */
export class LorekeeperBlockModel extends BaseTypeDataModel {
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      content: new fields.HTMLField({ required: false, blank: true, initial: "" }),
      inGameDate: new fields.StringField({ required: false, blank: true, initial: "" }),
      revealedAt: new fields.NumberField({ required: false, nullable: true, initial: null }),
      overrides: new fields.SchemaField({
        name: new fields.StringField({ required: false, blank: true, initial: "" }),
        subtitle: new fields.StringField({ required: false, blank: true, initial: "" }),
        image: new fields.FilePathField({
          categories: ["IMAGE"],
          required: false,
          blank: true,
          initial: ""
        }),
        status: new fields.StringField({ required: false, blank: true, initial: "" })
      })
    };
  }
}
