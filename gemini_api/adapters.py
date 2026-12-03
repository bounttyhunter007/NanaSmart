import os
from abc import ABC, abstractmethod

from google import genai
from google.genai import types


class AssistenteAdapter(ABC):
    """Contrato da aplicação para provedores de geração de conteúdo."""

    @abstractmethod
    def is_available(self) -> bool:
        raise NotImplementedError

    @abstractmethod
    def generate_content(
        self,
        system_instruction,
        user_prompt,
        history=None,
        model_candidates=None,
        temperature=0.4,
        response_mime_type=None,
        response_schema=None,
    ) -> tuple[str, str]:
        raise NotImplementedError


class GeminiAdapter(AssistenteAdapter):
    """Adapta o contrato da aplicação à API do SDK Google Gemini."""

    def get_client(self):
        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key or not api_key.strip() or api_key == "CHAVEAQKUI":
            return None

        try:
            return genai.Client(api_key=api_key)
        except Exception:
            return None

    def is_available(self) -> bool:
        return self.get_client() is not None

    def _build_contents(self, user_prompt: str, history=None) -> list[types.Content]:
        """Converte o histórico e o prompt da aplicação para o formato Content/Part do SDK."""
        contents = []
        if history:
            for item in history:
                role = "user" if item.get("role") == "user" else "model"
                contents.append(
                    types.Content(
                        role=role,
                        parts=[types.Part.from_text(text=item.get("text", ""))],
                    )
                )

        contents.append(
            types.Content(
                role="user",
                parts=[types.Part.from_text(text=user_prompt)],
            )
        )
        return contents

    def _build_config(
        self,
        system_instruction,
        temperature,
        response_mime_type=None,
        response_schema=None,
    ) -> types.GenerateContentConfig:
        """Traduz parâmetros de geração da aplicação para GenerateContentConfig."""
        config_kwargs = {
            "system_instruction": system_instruction,
            "temperature": temperature,
        }
        if response_mime_type:
            config_kwargs["response_mime_type"] = response_mime_type
        if response_schema is not None:
            if isinstance(response_schema, dict) and "response_json_schema" in types.GenerateContentConfig.model_fields:
                config_kwargs["response_json_schema"] = response_schema
            else:
                config_kwargs["response_schema"] = response_schema
        return types.GenerateContentConfig(**config_kwargs)

    def generate_content(
        self,
        system_instruction,
        user_prompt,
        history=None,
        model_candidates=None,
        temperature=0.4,
        response_mime_type=None,
        response_schema=None,
    ) -> tuple[str, str]:
        client = self.get_client()
        if not client:
            raise RuntimeError("A chave GEMINI_API_KEY não está configurada ou é inválida.")

        if model_candidates is None:
            model_candidates = [
                "gemini-3.5-flash",
                "gemini-2.5-flash",
                "gemini-flash-latest",
            ]

        contents = self._build_contents(user_prompt, history=history)
        config = self._build_config(
            system_instruction=system_instruction,
            temperature=temperature,
            response_mime_type=response_mime_type,
            response_schema=response_schema,
        )

        last_error = None
        for model_name in model_candidates:
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
                return response.text, model_name
            except Exception as error:
                error_text = str(error)
                recoverable = (
                    "503" in error_text
                    or "UNAVAILABLE" in error_text
                    or "ResourceExhausted" in error_text
                    or "429" in error_text
                    or "404" in error_text
                    or "NOT_FOUND" in error_text
                    or "not found" in error_text.lower()
                )
                last_error = error
                if recoverable:
                    continue
                raise

        raise RuntimeError(f"Todos os modelos falharam. Erro: {last_error}")


def get_ai_adapter() -> AssistenteAdapter:
    """Ponto de composição: views dependem do contrato, não do SDK."""
    return GeminiAdapter()
