# Makefile — Lorekeeper (Foundry VTT v14+)
#
# Uso: `make` (ou `make help`) lista todos os comandos disponíveis.
#      Variáveis sobrescrevíveis: FOUNDRY_DATA, FOUNDRY_APP.

FOUNDRY_MODULE := lorekeeper
FOUNDRY_APP    ?= $(HOME)/Documents/FoundryVTT/FoundryVTT-14.370
FOUNDRY_DATA   ?= $(HOME)/Library/Application Support/FoundryVTT/Data
DIST_DIR       := $(CURDIR)/dist
BUNDLE_DIR     := $(DIST_DIR)/$(FOUNDRY_MODULE)
BUNDLE_ZIP     := $(DIST_DIR)/$(FOUNDRY_MODULE).zip

.DEFAULT_GOAL := help

.PHONY: help check test bundle package deploy link unlink start-foundry clean

help: ## Mostra esta ajuda
	@echo "Lorekeeper — Foundry VTT v14+ Module"
	@echo ""
	@echo "Uso: make <alvo>"
	@echo ""
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*## "}; {printf "  %-15s %s\n", $$1, $$2}'

check: ## Valida module.json, paridade i18n, sintaxe JS e testes unitários
	@python3 -c 'import json; \
		flat=lambda d,p="": {f"{p}.{k}" if p else k for k,v in d.items() if not isinstance(v,dict)} | \
		set().union(*(flat(v,f"{p}.{k}" if p else k) for k,v in d.items() if isinstance(v,dict))); \
		json.load(open("module.json")); \
		en=flat(json.load(open("lang/en.json"))); \
		pt=flat(json.load(open("lang/pt-BR.json"))); \
		assert en==pt, f"i18n mismatch: en-pt={en-pt}, pt-en={pt-en}"; \
		print(f"i18n OK ({len(en)} chaves)")'
	@for f in scripts/*.mjs scripts/*/*.mjs tools/*.mjs tests/*.mjs; do node --check "$$f" || exit 1; done
	@node --test tests/*.test.mjs

test: check ## Alias para check

package: check ## Gera dist/module.zip e dist/module.json validados para GitHub Release
	@bash tools/package.sh

bundle: check ## Gera o bundle limpo em dist/lorekeeper/ e dist/lorekeeper.zip
	@rm -rf "$(BUNDLE_DIR)" "$(BUNDLE_ZIP)"
	@mkdir -p "$(BUNDLE_DIR)"
	@cp -R module.json LICENSE README.md CHANGELOG.md assets lang scripts styles templates "$(BUNDLE_DIR)/"
	@cp module.json "$(DIST_DIR)/module.json"
	@cd "$(DIST_DIR)" && zip -rq "$(FOUNDRY_MODULE).zip" "$(FOUNDRY_MODULE)"
	@echo "Bundle pronto: $(BUNDLE_DIR) e $(BUNDLE_ZIP)"

link: ## Cria symlink deste worktree direto em Foundry Data/modules/lorekeeper (dev instantâneo)
	@test -d "$(FOUNDRY_DATA)/modules" || { echo "Pasta não encontrada: $(FOUNDRY_DATA)/modules"; exit 1; }
	@if [ -e "$(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE)" ] && [ ! -L "$(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE)" ]; then \
		echo "Já existe uma pasta real em $(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE); remova-a antes."; exit 1; fi
	@ln -sfn "$(CURDIR)" "$(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE)"
	@echo "Symlink criado: $(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE) -> $(CURDIR)"

deploy: bundle ## Gera o bundle e disponibiliza em FoundryVTT-14.370 (via symlink para dist/lorekeeper)
	@test -d "$(FOUNDRY_APP)" || { echo "Build do Foundry não encontrada: $(FOUNDRY_APP)"; exit 1; }
	@test -d "$(FOUNDRY_DATA)/modules" || { echo "Pasta não encontrada: $(FOUNDRY_DATA)/modules"; exit 1; }
	@if [ -e "$(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE)" ] && [ ! -L "$(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE)" ]; then \
		echo "Já existe uma pasta real em $(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE); remova-a antes."; exit 1; fi
	@ln -sfn "$(BUNDLE_DIR)" "$(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE)"
	@echo "Bundle disponibilizado para $(FOUNDRY_APP):"
	@echo "  $(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE) -> $(BUNDLE_DIR)"

unlink: ## Remove o symlink do módulo no Foundry local
	@if [ -L "$(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE)" ]; then \
		rm "$(FOUNDRY_DATA)/modules/$(FOUNDRY_MODULE)"; \
		echo "Symlink removido."; \
	else \
		echo "Nenhum symlink encontrado."; \
	fi

start-foundry: ## Inicia o servidor FoundryVTT-14.370 local
	@$(MAKE) -C "$(FOUNDRY_APP)" start

clean: ## Remove artefatos gerados em dist/
	@rm -rf "$(DIST_DIR)"
	@echo "Removido: $(DIST_DIR)"
